// Play limits (2026-11-23, reworked 2026-11-27 and 2026-12-03).
// On for every player by default (Matt, 2026-11-23: "let's make these global limits"), the same in
// App Shack and the App Store app (Matt, 2026-12-03); Settings can still switch it off on one device.
//
// No night lock and no session lock any more: the 30 min session is a gentle nudge now (src/nudge.ts).
// What can still lock:
// - Daily: at most `dailyMs` of play in any rolling `windowMs` (2 h in 24 h). Once hit, it
//   reopens when enough old play has dropped out of the window to give back `minGameMs`.
// - Promise: the player tapped "One more game" → "Hold me to it" on a nudge; after that game
//   the game closes for `holdMs` (2 h). Applies even with the limits switched off (they asked).
// A session = play since the last break of `breakMs` (15 min); nudges count from its start.
// The caller (main.ts) only applies a lock between games.
//
// Counts time the game is on screen and not paused / over; gaps over 2 s don't count.
// Play is kept as merged [start, end] segments (ms) in localStorage, pruned to the window.
// Knobs live in tweaks.json (limit.*).
import { tweak } from "./tweaks"

const K_ON = "bp_limit_on"
const K_LOG = "bp_limit_log"
const K_REOPEN = "bp_limit_reopen"
const K_WARNED = "bp_limit_warned"
const K_HOLD = "bp_limit_hold"
const K_PROMISE = "bp_limit_promise"
const OLD_KEYS = ["bp_limit_day", "bp_limit_ms", "bp_limit_warned_day"]

/** Max gap between two ticks that still counts as play (and joins two segments). */
const TICK_CAP = 2000

export type LimitReason = "daily" | "promise"
export type LimitState =
	| { locked: false; remainingMs: number; reason: LimitReason }
	| { locked: true; reason: LimitReason; reopenAt: Date }

type Seg = [number, number]

function store(key: string, value?: string | null): string | null {
	try {
		if (value === undefined) return localStorage.getItem(key)
		if (value === null) localStorage.removeItem(key)
		else localStorage.setItem(key, value)
	} catch {}
	return null
}

export class PlayLimit {
	dailyMs: number
	windowMs: number
	sessionMs: number
	breakMs: number
	minGameMs: number
	warnMs: number
	holdMs: number
	private last = 0

	constructor() {
		this.dailyMs = tweak("limit.dailyMinutes", 120) * 60_000
		this.windowMs = tweak("limit.windowHours", 24) * 3_600_000
		this.sessionMs = tweak("limit.sessionMinutes", 30) * 60_000
		this.breakMs = tweak("limit.breakMinutes", 15) * 60_000
		this.minGameMs = tweak("limit.reopenMinutes", 10) * 60_000
		this.warnMs = tweak("limit.warnMinutes", 5) * 60_000
		this.holdMs = tweak("limit.holdHours", 2) * 3_600_000
		// Test builds: VITE_LIMIT_TEST="daily=40,window=300,session=20,break=10,reopen=5,warn=5,hold=8" (seconds)
		// shortens everything and turns it on.
		const test = import.meta.env.VITE_LIMIT_TEST as string | undefined
		if (test) {
			const p = Object.fromEntries(test.split(",").map((kv) => kv.split("=").map((s) => s.trim())))
			if (p.daily) this.dailyMs = Number(p.daily) * 1000
			if (p.window) this.windowMs = Number(p.window) * 1000
			if (p.session) this.sessionMs = Number(p.session) * 1000
			if (p.break) this.breakMs = Number(p.break) * 1000
			if (p.reopen) this.minGameMs = Number(p.reopen) * 1000
			if (p.warn) this.warnMs = Number(p.warn) * 1000
			if (p.hold) this.holdMs = Number(p.hold) * 1000
			this.enabled = true
		}
		this.minGameMs = Math.min(this.minGameMs, this.dailyMs)
		for (const k of OLD_KEYS) store(k, null)
	}

	/** Hard daily lock on? Off until the player picks it: the first time they reach the daily amount, a nudge
	 *  asks "just remind me" or "hold me to it" (Matt, 2026-12-03). Same default everywhere, App Shack included. */
	get enabled() {
		return store(K_ON) === "true"
	}
	/** True once the player has picked (either way), so the first-time question isn't asked again. */
	get chosen() {
		return store(K_ON) !== null
	}
	set enabled(v: boolean) {
		store(K_ON, String(v))
	}

	private log(): Seg[] {
		try {
			const v = JSON.parse(store(K_LOG) || "[]")
			return Array.isArray(v) ? v.filter((s) => Array.isArray(s) && s.length === 2 && s[1] >= s[0]) : []
		} catch {
			return []
		}
	}
	private saveLog(segs: Seg[]) {
		store(K_LOG, JSON.stringify(segs))
	}

	/** Play inside the rolling window ending at `now`. */
	playedMs(now = new Date()) {
		const t = now.getTime()
		const from = t - this.windowMs
		let sum = 0
		for (const [a, b] of this.log()) sum += Math.max(0, Math.min(b, t) - Math.max(a, from))
		return sum
	}

	/** Play since the last break of at least `breakMs` (0 if that break is happening now). */
	sessionPlayedMs(now = new Date()) {
		const t = now.getTime()
		const segs = this.log()
		if (!segs.length || t - segs[segs.length - 1][1] >= this.breakMs) return 0
		let sum = 0
		for (let i = segs.length - 1; i >= 0; i--) {
			sum += segs[i][1] - segs[i][0]
			if (i > 0 && segs[i][0] - segs[i - 1][1] >= this.breakMs) break
		}
		return sum
	}

	/** Start (ms) of the current session's first stretch of play, or 0 if a break is happening now. */
	sessionStartMs(now = new Date()) {
		const t = now.getTime()
		const segs = this.log()
		if (!segs.length || t - segs[segs.length - 1][1] >= this.breakMs) return 0
		let i = segs.length - 1
		while (i > 0 && segs[i][0] - segs[i - 1][1] < this.breakMs) i--
		return segs[i][0]
	}

	/** Call about once a second. `active` = game on screen, not paused, not over.
	 *  Records play even with the limits off: the nudges count it too. */
	tick(active: boolean, now = new Date()) {
		const t = now.getTime()
		const delta = this.last ? Math.min(Math.max(t - this.last, 0), TICK_CAP) : 0
		this.last = t
		if (!active || delta <= 0) return
		const segs = this.log().filter(([, b]) => b > t - this.windowMs)
		const lastSeg = segs[segs.length - 1]
		const start = t - delta
		if (lastSeg && start - lastSeg[1] <= TICK_CAP / 2) lastSeg[1] = Math.max(lastSeg[1], t)
		else segs.push([start, t])
		this.saveLog(segs)
	}

	/** Earliest moment the rolling total falls to `dailyMs - minGameMs` (no new play assumed). */
	private dailyReopen(now: Date) {
		const t = now.getTime()
		const from = t - this.windowMs
		let need = this.playedMs(now) - (this.dailyMs - this.minGameMs)
		for (const [a0, b] of this.log()) {
			const a = Math.max(a0, from)
			if (b <= a) continue
			if (b - a >= need) return new Date(a + need + this.windowMs)
			need -= b - a
		}
		return new Date(t)
	}

	/** "One more game" promise: "armed" (tapped Hold me to it), "playing" (that game is on). */
	get promise(): "armed" | "playing" | null {
		const v = store(K_PROMISE)
		return v === "armed" || v === "playing" ? v : null
	}
	set promise(v: "armed" | "playing" | null) {
		store(K_PROMISE, v)
	}
	/** The promised game is over: close for `holdMs` from now. */
	keepPromise(now = new Date()) {
		this.promise = null
		store(K_HOLD, String(now.getTime() + this.holdMs))
	}

	state(now = new Date()): LimitState {
		const t = now.getTime()
		let holdAt = Number(store(K_HOLD)) || 0
		if (holdAt && holdAt <= t) {
			store(K_HOLD, null)
			holdAt = 0
		}
		if (!this.enabled) {
			if (holdAt) return { locked: true, reason: "promise", reopenAt: new Date(holdAt) }
			return { locked: false, remainingMs: Infinity, reason: "daily" }
		}
		// Daily: once hit, stays shut until enough comes back for a game (stored, so it holds across launches).
		let dailyAt = Number(store(K_REOPEN)) || 0
		if (dailyAt && dailyAt <= t) {
			store(K_REOPEN, null)
			dailyAt = 0
		}
		const dailyLeft = this.dailyMs - this.playedMs(now)
		if (dailyLeft <= 0) {
			// Recomputed while a finishing game keeps adding play, so the reopen time moves with it.
			const at = this.dailyReopen(now).getTime()
			if (at > dailyAt) dailyAt = at
			if (dailyAt > t) store(K_REOPEN, String(dailyAt))
		}
		if (dailyAt > t || holdAt > t) {
			// Both: show the one that reopens later.
			return dailyAt >= holdAt
				? { locked: true, reason: "daily", reopenAt: new Date(dailyAt) }
				: { locked: true, reason: "promise", reopenAt: new Date(holdAt) }
		}
		return { locked: false, remainingMs: dailyLeft, reason: "daily" }
	}

	/** True once each time play gets within `warnMs` of a limit. */
	shouldWarn(now = new Date()) {
		const s = this.state(now)
		if (s.locked || s.remainingMs > this.warnMs * 2) {
			store(K_WARNED, null)
			return false
		}
		if (s.remainingMs > this.warnMs || store(K_WARNED)) return false
		store(K_WARNED, "1")
		return true
	}

	/** The rolling window in words: "24 h", or "24 hours" with `long`. */
	windowText(long = false) {
		const h = this.windowMs / 3_600_000
		if (Number.isInteger(h)) return long ? `${h} hour${h === 1 ? "" : "s"}` : `${h} h`
		return formatDuration(this.windowMs)
	}

	describe() {
		return `${formatDuration(this.dailyMs)} in any ${this.windowText()}`
	}
}

export function formatClock(d: Date) {
	return d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })
}

export function formatDuration(ms: number) {
	const totalMin = Math.max(0, Math.ceil(ms / 60_000))
	const h = Math.floor(totalMin / 60)
	const m = totalMin % 60
	if (h && m) return `${h} h ${m} min`
	if (h) return `${h} h`
	if (totalMin === 0) return "0 min"
	return `${m} min`
}

/**
 * Whether a lock that is due should land now. A game in progress (a block placed, or its
 * game-over screen showing) always finishes first (Matt, 2026-11-27: "we never interrupt the
 * player mid game"); the lock then lands when the next game would start, or on launch.
 */
export function lockLandsNow(o: { firstCheck: boolean; nextGameStarting: boolean; alreadyLocked: boolean; midGame: boolean }) {
	return o.firstCheck || o.nextGameStarting || o.alreadyLocked || !o.midGame
}
