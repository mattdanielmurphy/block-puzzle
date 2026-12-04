// @vitest-environment node
import { describe, it, expect, beforeEach } from "vitest"

const mem: Record<string, string> = {}
;(globalThis as any).localStorage = {
	getItem: (k: string) => (k in mem ? mem[k] : null),
	setItem: (k: string, v: string) => (mem[k] = String(v)),
	removeItem: (k: string) => delete mem[k],
}
const { PlayLimit } = await import("../src/playLimit")
const { Nudges } = await import("../src/nudge")

const MIN = 60_000
const at = (h: number, m = 0, day = 23) => new Date(2026, 10, day, h, m, 0)

function play(l: InstanceType<typeof PlayLimit>, start: number, ms: number) {
	for (let t = start; t <= start + ms; t += 1000) l.tick(true, new Date(t))
	return start + ms
}
function setup() {
	const l = new PlayLimit()
	return { l, n: new Nudges(l) }
}

describe("Nudges", () => {
	beforeEach(() => Object.keys(mem).forEach((k) => delete mem[k]))

	it("break nudge after 30 min in a row, then at growing gaps (15, 22.5 min)", () => {
		const { l, n } = setup()
		let t = play(l, at(14).getTime(), 29 * MIN)
		expect(n.due(new Date(t))).toBe(null)
		t = play(l, t, 2 * MIN)
		expect(n.due(new Date(t))).toBe("break")
		n.shown("break", new Date(t))
		expect(n.due(new Date(t))).toBe(null)
		t = play(l, t, 14 * MIN)
		expect(n.due(new Date(t))).toBe(null)
		t = play(l, t, 2 * MIN)
		expect(n.due(new Date(t))).toBe("break")
		n.shown("break", new Date(t))
		t = play(l, t, 21 * MIN)
		expect(n.due(new Date(t))).toBe(null)
		t = play(l, t, 2 * MIN)
		expect(n.due(new Date(t))).toBe("break")
	})

	it("a 15 min break starts over", () => {
		const { l, n } = setup()
		let t = play(l, at(14).getTime(), 31 * MIN)
		n.shown("break", new Date(t))
		t = play(l, t + 16 * MIN, 20 * MIN)
		expect(n.due(new Date(t))).toBe(null)
		t = play(l, t, 11 * MIN)
		expect(n.due(new Date(t))).toBe("break")
	})

	it("bedtime nudge after 10 min of play past midnight", () => {
		const { l, n } = setup()
		let t = play(l, at(0, 30, 24).getTime(), 9 * MIN)
		expect(n.due(new Date(t))).toBe(null)
		t = play(l, t, 2 * MIN)
		expect(n.due(new Date(t))).toBe("bedtime")
	})

	it("no bedtime nudge in the evening or after 5 AM", () => {
		const { l, n } = setup()
		let t = play(l, at(22).getTime(), 12 * MIN)
		expect(n.due(new Date(t))).toBe(null)
		const b = setup()
		Object.keys(mem).forEach((k) => delete mem[k])
		t = play(b.l, at(6, 0, 24).getTime(), 12 * MIN)
		expect(b.n.due(new Date(t))).toBe(null)
	})

	it("crossing midnight after a break nudge brings the bedtime one sooner", () => {
		const { l, n } = setup()
		let t = play(l, at(23, 25).getTime(), 31 * MIN) // 23:56
		n.shown("break", new Date(t))
		t = play(l, t, 8 * MIN) // 00:04, 8 min since: half the first gap
		expect(n.due(new Date(t))).toBe("bedtime")
	})

	it("daily: first time at 2 h asks; 'just remind me' → reminder once per 24 h; hard limit → no nudge, a lock", () => {
		const { l, n } = setup()
		n.enabled = false // even with nudges off, the one-time question comes
		let t = play(l, at(8).getTime(), 2 * 60 * MIN + MIN)
		expect(n.due(new Date(t))).toBe("daily")
		n.shown("daily", new Date(t))
		l.enabled = false // just remind me
		expect(n.due(new Date(t))).toBe(null) // nudges off → no more reminders
		n.enabled = true
		expect(n.due(new Date(t + MIN))).not.toBe("daily")
		l.enabled = true // hold me to it
		expect(n.due(new Date(t))).not.toBe("daily")
		expect(l.state(new Date(t)).locked).toBe(true)
	})

	it("never tell me again: silent for good, Settings can turn it back on", () => {
		const { l, n } = setup()
		const t = play(l, at(14).getTime(), 40 * MIN)
		n.enabled = false
		expect(new Nudges(l).due(new Date(t))).toBe(null)
		n.enabled = true
		expect(n.due(new Date(t))).toBe("break")
	})
})
