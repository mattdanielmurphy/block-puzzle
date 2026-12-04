// Gentle nudges (Matt, 2026-12-03), in place of the old 30 min session lock and night lock.
// - Break: after `limit.sessionMs` (30 min) of play in a row, "Time for a little break?", then again
//   at growing gaps (15, 22, 34… min of more play) while they keep playing.
// - Bedtime: play between `nudge.nightStartHour` and `nudge.nightEndHour` (00:00–05:00): after
//   `nudge.bedtimeMinutes` (10) of that session, "It's getting late", then on the same growing gaps.
// Shown only between games (main.ts shows it on the game-over screen), never mid-run.
// "Never tell me this stuff again, I got it" switches both off for good; Settings can turn them back on.
// A session is the play limit's session: play since the last 15 min break (PlayLimit.sessionStartMs).
import type { PlayLimit } from "./playLimit"
import { tweak } from "./tweaks"

const K_OFF = "bp_nudge_off"
const K_STATE = "bp_nudge_state"
const K_DAILY = "bp_nudge_daily"

export type NudgeKind = "break" | "bedtime" | "daily"

type State = { session: number; count: number; lastPlayed: number; bedtime: boolean }

function get(key: string) {
	try {
		return localStorage.getItem(key)
	} catch {
		return null
	}
}
function set(key: string, v: string | null) {
	try {
		if (v === null) localStorage.removeItem(key)
		else localStorage.setItem(key, v)
	} catch {}
}

export class Nudges {
	bedtimeMs: number
	firstGapMs: number
	gapGrowth: number
	nightStart: number
	nightEnd: number

	constructor(private limit: PlayLimit) {
		this.bedtimeMs = tweak("nudge.bedtimeMinutes", 10) * 60_000
		this.firstGapMs = tweak("nudge.firstGapMinutes", 15) * 60_000
		this.gapGrowth = tweak("nudge.gapGrowth", 1.5)
		this.nightStart = tweak("nudge.nightStartHour", 0)
		this.nightEnd = tweak("nudge.nightEndHour", 5)
		// Test builds: VITE_LIMIT_TEST="...,bedtime=4,gap=6" (seconds)
		const test = import.meta.env.VITE_LIMIT_TEST as string | undefined
		if (test) {
			const p = Object.fromEntries(test.split(",").map((kv) => kv.split("=").map((s) => s.trim())))
			if (p.bedtime) this.bedtimeMs = Number(p.bedtime) * 1000
			if (p.gap) this.firstGapMs = Number(p.gap) * 1000
		}
	}

	get enabled() {
		return get(K_OFF) !== "1"
	}
	set enabled(v: boolean) {
		set(K_OFF, v ? null : "1")
	}

	isLate(now = new Date()) {
		const h = now.getHours()
		return this.nightStart <= this.nightEnd ? h >= this.nightStart && h < this.nightEnd : h >= this.nightStart || h < this.nightEnd
	}

	/** Gap after the nth nudge (n ≥ 1): 15, 22.5, 34… min. */
	gap(n: number) {
		return this.firstGapMs * Math.pow(this.gapGrowth, Math.max(0, n - 1))
	}

	private state(now: Date): State {
		const session = this.limit.sessionStartMs(now)
		try {
			const s = JSON.parse(get(K_STATE) || "null") as State | null
			if (s && s.session === session) return s
		} catch {}
		return { session, count: 0, lastPlayed: 0, bedtime: false }
	}

	/** Session play (ms) at which the next nudge is due. */
	nextAt(now = new Date()) {
		const s = this.state(now)
		const late = this.isLate(now)
		if (s.count === 0) return late ? Math.min(this.bedtimeMs, this.limit.sessionMs) : this.limit.sessionMs
		const regular = s.lastPlayed + this.gap(s.count)
		// Crossed into the night after a break nudge: the first bedtime one comes sooner.
		if (late && !s.bedtime) return Math.min(regular, Math.max(this.bedtimeMs, s.lastPlayed + this.firstGapMs / 2))
		return regular
	}

	/** Which nudge is due now, if any. */
	due(now = new Date()): NudgeKind | null {
		// Daily amount reached without the hard lock: the first time asks remind-or-lock (even with nudges off,
		// it's a one-time question); after that a reminder at most once per window, if nudges are on.
		if (!this.limit.enabled && this.limit.playedMs(now) >= this.limit.dailyMs) {
			const last = Number(get(K_DAILY)) || 0
			if (!this.limit.chosen || (this.enabled && now.getTime() - last >= this.limit.windowMs)) return "daily"
		}
		if (!this.enabled || !this.limit.sessionStartMs(now)) return null
		if (this.limit.sessionPlayedMs(now) < this.nextAt(now)) return null
		return this.isLate(now) ? "bedtime" : "break"
	}

	/** Call once a nudge is on screen. */
	shown(kind: NudgeKind, now = new Date()) {
		if (kind === "daily") {
			set(K_DAILY, String(now.getTime()))
			return
		}
		const s = this.state(now)
		s.count++
		s.lastPlayed = this.limit.sessionPlayedMs(now)
		if (kind === "bedtime") s.bedtime = true
		set(K_STATE, JSON.stringify(s))
	}
}
