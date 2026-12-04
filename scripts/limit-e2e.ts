// Headless-Chrome check of the play limits and nudges (2026-11-27, 2026-12-03): no night lock at 3 AM,
// the bedtime nudge on the game-over screen (never mid-game), "One more game" → "Hold me to it" →
// a lock after that game that lifts after the hold, "Never tell me this stuff again", and a rolling
// daily lock that reopens when old play leaves the window. Screenshots light and dark to tmp/limit-*.png.
// Needs a test build served on :4789 (times in seconds):
//   CAP=1 VITE_LIMIT_TEST="daily=40,window=60,session=6,break=5,reopen=5,warn=2,hold=8,bedtime=4,gap=6" bun x vite build --outDir tmp/limit-dist
//   bun x vite preview --outDir tmp/limit-dist --port 4789
// Then: bun scripts/limit-e2e.ts
const PORT = 9333
const proc = Bun.spawn(["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "--headless=new", `--remote-debugging-port=${PORT}`, `--user-data-dir=${process.cwd()}/tmp/chrome-cdp`, "--force-prefers-reduced-motion", "--window-size=430,900", "about:blank"], { stderr: "ignore", stdout: "ignore" })
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
let targets: any[] = []
for (let i = 0; i < 40; i++) { await sleep(500); try { targets = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json(); if (targets.length) break } catch {} }
const page = targets.find((t: any) => t.type === "page")
const ws = new WebSocket(page.webSocketDebuggerUrl)
await new Promise((r) => (ws.onopen = r))
let id = 0
const pending = new Map<number, (v: any) => void>()
ws.onmessage = (m) => { const d = JSON.parse(m.data as string); if (d.method === "Runtime.exceptionThrown") console.log("PAGE EXC", JSON.stringify(d.params.exceptionDetails).slice(0, 600)); if (d.id && pending.has(d.id)) { pending.get(d.id)!(d.result); pending.delete(d.id) } }
const send = (method: string, params: any = {}) => new Promise<any>((r) => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })) })
const ev = async (expr: string) => { const r = await send("Runtime.evaluate", { expression: expr, returnByValue: true }); if (r?.exceptionDetails) console.log("EXC", r.exceptionDetails.exception?.description?.slice(0, 200)); return r?.result?.value }
const shot = async (name: string) => { const r = await send("Page.captureScreenshot"); await Bun.write(`tmp/limit-${name}.png`, Buffer.from(r.data, "base64")) }
const state = async () => JSON.parse(await ev(`JSON.stringify({ hour: new Date().getHours(), locked: !document.getElementById('limit-overlay').classList.contains('hidden'), title: document.getElementById('limit-title').textContent, toast: document.getElementById('limit-toast').textContent, over: __app.engine.isGameOver, placed: __app.firstBlockPlaced })`))
let ok = true
const check = (name: string, pass: boolean, detail: any) => { ok &&= pass; console.log(`${pass ? "PASS" : "FAIL"} ${name}: ${JSON.stringify(detail)}`) }
const shotsBothModes = async (name: string) => {
	for (const mode of ["light", "dark"]) {
		await send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: mode }] })
		await sleep(300)
		await shot(`${name}-${mode}`)
	}
	await send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: "light" }] })
}

await send("Runtime.enable")
await send("Emulation.setDeviceMetricsOverride", { width: 430, height: 900, deviceScaleFactor: 2, mobile: true })
// Pretend it's 3 AM: pick the fixed-offset time zone where the local hour is 3 right now.
const utcH = new Date().getUTCHours()
let off = (3 - utcH + 24) % 24
if (off > 14) off -= 24
await send("Emulation.setTimezoneOverride", { timezoneId: off === 0 ? "Etc/GMT" : `Etc/GMT${off > 0 ? "-" : "+"}${Math.abs(off)}` })
const url = process.argv[2] || "http://localhost:4789/"
const fresh = async (extra = "") => {
	// Leave the page first: the running app saves its state on unload, which would undo the clear.
	await send("Page.navigate", { url: "about:blank" })
	await sleep(300)
	await send("Storage.clearDataForOrigin", { origin: new URL(url).origin, storageTypes: "all" })
	await send("Page.navigate", { url })
	await sleep(1200)
	await ev(`localStorage.clear(); localStorage.setItem('bp_tutorial_completed','true'); localStorage.setItem('bp_chill_mode','true'); ${extra}; true`)
	await send("Page.navigate", { url })
	for (let i = 0; i < 60 && !(await ev("typeof __app !== 'undefined'")); i++) await sleep(500)
	await sleep(800)
}
const placeBlock = () => ev(`(() => { const a = __app; for (let i = 0; i < 3; i++) for (let r = 0; r < 9; r++) for (let c = 0; c < 9; c++) { if (a.firstBlockPlaced) return true; const s = a.engine.currentShapes[i]; if (!s) continue; a.dragShape = s; a.dragPos = null; a.onDragEnd(r, c) } return a.firstBlockPlaced })()`)

// 1. No night lock: it's 3 AM local and the game is open.
await fresh()
const s0 = await state()
check("no night lock at 3 AM", s0.hour === 3 && !s0.locked, s0)

// 2. Bedtime nudge (3 AM, bedtime=4 s): never mid-game, shows on the game-over screen.
const nudge = async () => JSON.parse(await ev(`JSON.stringify({ shown: !document.getElementById('nudge-card').classList.contains('hidden'), step: document.getElementById('nudge-card').dataset.step, title: document.getElementById('nudge-title').textContent, primary: document.getElementById('nudge-primary').textContent })`))
const click = (id: string) => ev(`document.getElementById('${id}').click(); true`)
check("placed a block", await placeBlock(), "")
await sleep(6000)
const n0 = await nudge()
check("no nudge mid-game", !n0.shown, n0)
await ev(`__app.endGame(); true`)
await sleep(2200)
const n1 = await nudge()
check("bedtime nudge on the game-over screen", n1.shown && n1.title === "It's getting late" && n1.primary === "Head to bed", n1)
await shotsBothModes("nudge-bedtime")
await click("nudge-secondary")
await sleep(300)
const n2 = await nudge()
check("'One more game' asks to hold you to it", n2.shown && n2.step === "hold" && n2.title === "Want me to hold you to that?", n2)
await shotsBothModes("nudge-hold")
await click("nudge-primary")
await sleep(300)
check("'Hold me to it' arms the promise", !(await nudge()).shown && (await ev(`localStorage.getItem('bp_limit_promise')`)) === "armed", "")
// 3. The promised game: plays out in full, then the lock lands at the next game and lifts after hold (8 s).
await ev(`__app.restart(); true`)
await sleep(500)
check("promised game starts", (await ev(`localStorage.getItem('bp_limit_promise')`)) === "playing" && !(await state()).locked, "")
await placeBlock()
await ev(`__app.endGame(); true`)
await sleep(2200)
const p1 = await state()
check("promised game's score stays on screen", !p1.locked && p1.over && /one more game/.test(p1.toast) && !(await nudge()).shown, p1)
await ev(`__app.restart(); true`)
await sleep(1500)
const p2 = await state()
check("promise lock lands at the next game", p2.locked && p2.title === "You said one more", p2)
await shotsBothModes("promise")
await sleep(8000)
check("promise lock lifts after the hold", !(await state()).locked, "")

// 3b. "Never tell me this stuff again": no more nudges, and Settings shows them off.
await fresh()
await placeBlock()
await sleep(6000)
await ev(`__app.endGame(); true`)
await sleep(2200)
check("nudge shows before opting out", (await nudge()).shown, "")
await click("nudge-never")
await sleep(300)
check("opt-out hides it and flips the Settings switch", !(await nudge()).shown && (await ev(`document.getElementById('nudge-toggle').checked`)) === false, "")
await ev(`__app.restart(); true`)
await sleep(500)
await placeBlock()
await sleep(12000)
await ev(`__app.endGame(); true`)
await sleep(2200)
check("no nudge after opting out", !(await nudge()).shown, "")

// 3c. First time at the daily amount (no choice yet): remind-or-lock question. Screenshot only.
await ev(`localStorage.removeItem('bp_limit_on'); __app.showNudge('daily'); true`)
await sleep(400)
const d0 = await nudge()
check("daily question asks remind or hard limit", d0.shown && d0.primary === "Just remind me", d0)
await shotsBothModes("nudge-daily")
await click("nudge-primary")

// 4. Rolling daily window (40 s in any 60 s): seed play spread over the last minute.
await fresh(`const n = Date.now(); localStorage.setItem('bp_limit_log', JSON.stringify([[n-58000,n-43000],[n-37000,n-22000],[n-16000,n-6000]]))`)
const s5 = await state()
check("daily lock on launch", s5.locked && s5.title === "That's plenty for today", s5)
await shotsBothModes("daily")
// 40 s played; reopen once 5 s have left the window: (n-58 s + 5 s) + 60 s = n + 7 s. Not a fixed-hour reset.
const reopenIn = await ev(`document.getElementById('limit-reopen-in').textContent`)
await sleep(9000)
const s6 = await state()
check("daily lock reopens when old play leaves the window", !s6.locked, { ...s6, reopenIn })

console.log(ok ? "ALL PASS" : "SOME FAILED")
ws.close(); proc.kill()
process.exit(ok ? 0 : 1)
