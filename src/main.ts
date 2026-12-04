import { BlockClearEffect, FloatingTextEffect } from "./ui/effects"
import { GRID_SIZE, SavedAppState, Shape } from "./engine/types"

import { GameEngine } from "./engine/logic"
import { GameRenderer } from "./ui/renderer"
import { InputManager } from "./ui/input"
import { Modal } from "./ui/modal"
import { PowerupType } from "./engine/powerups"
import { Simulator } from "./simulation/simulator"
import { THEME } from "./ui/theme"
import { TutorialManager } from "./ui/tutorial"
import { VERSION } from "./version"
import { haptics, mirrorCursorToMac } from "./haptics"
import { LockedPointer } from "./ui/lockedPointer"
import { sound } from "./audio"
import { tweak } from "./tweaks"
import { DragHaptics, bestPlacement } from "./ui/dragFeel"
import { PlayLimit, formatClock, formatDuration, lockLandsNow } from "./playLimit"
import { Nudges, type NudgeKind } from "./nudge"
import { SHOTS, runDemo } from "./demo"
import { inject } from "@vercel/analytics"

// In dev mode, ensure any broken PWA service workers from previous runs are unregistered
if (import.meta.env.DEV && "serviceWorker" in navigator) {
	navigator.serviceWorker.getRegistrations().then((registrations) => {
		for (const registration of registrations) {
			registration.unregister()
			console.log("Unregistered dev service worker.")
		}
	})
}

/** App Shack's public TestFlight build (window.superapp.public): offline play only, no leaderboard, names, IP lookup or
 *  analytics (index.html hides the leaderboard UI). */
const PUBLIC = (window as any).superapp?.public === true

const GAME_OVER_QUOTES = [
	"A valiant effort.",
	"It's about the friends you made along the way.",
	"Don't be sad.",
	"You may have lost, but you're still a winner in my books.",
	"Good job.",
	"You showed those blocks who's boss.",
	"I love you.",
	"Not bad, guy.",
	"Way to go, sport!",
	"There's always next year.",
	"Thank you, come again.",
	"Rate and subscribe.",
	"Why did you do that?",
	"Be better.",
	"Pretty, pretty, pretty good.",
	"Swell effort, friend.",
	"This guy gets it.",
	"No cheating.",
	"We all lose eventually.",
	"Next time, you'll beat it.",
	"You were so close to winning!",
	"That was almost impressive.",
	"Better luck next time, champ.",
	"You gave it your all. Well, maybe 60%.",
	"The blocks have spoken.",
	"Ouch. That hurt to watch.",
	"You'll get 'em next time, tiger.",
	"At least you tried.",
	"The grid gods were not in your favor.",
	"You fought bravely. You lost, but bravely.",
	"That's what I call a learning experience.",
	"Close, but no cigar.",
	"You're getting warmer. Or colder. Hard to tell.",
	"The blocks win this round.",
	"You're still my favorite player.",
	"Mistakes were made.",
	"That's one for the history books.",
	"You're the handsomest block-placer in all the realm.",
	"How did you even--just kidding, I know how you even.",
	"You're the best block-placer I've ever seen.",
	"You got skills, kid.",
	"What the hell?",
	"Not quite my tempo.",
	"Were you rushing or were you dragging?",
	"Oh brother, this guy stinks!",
	"You call that a game?",
	"You're the worst block-placer I've ever seen.",
	"You're not going to win the tournament with that kind of play.",
	"The blocks will have their revenge.",
	"I give you an 8/10.",
	"What's your major malfunction? No, really, I want to help.",
	"Actions always have consequences.",
	"Coffee is for closers.",
	"ABP: Always Be Placing.",
	"Just keep swimming.",
	"If you ain't first, you're last.",
	"Don't forget to bring a towel!",
	"You're not the first to fall for this.",
	"Give it a rest, will you?",
	"Yeah, ok buddy...",
	"Again?",
	"Tell your friends.",
	"Don't tell anybody about this...",
	"This will be our little secret.",
	"What a long strange trip it's been.",
	"Seen any good movies lately?",
	"You're like, scary good. Just kidding.",
	"I want to play a game.",
	"There's always money in the banana stand.",
	"Always leave a note.",
	"Stay in school.",
	"You win a prize! Go to the door, there's a package there waiting for you. No, really. Would I lie about that?",
	"Can I get your autograph?",
	"Are you classically trained?",
	"You should see me play.",
	"Where do you get off?",
	"What's your problem?",
	"Did you know there are 400k species of beetle? That's a lot.",
	"Did you know giraffes face a 30 times higher lightning strike risk than humans due to their height?",
	"Did you know clouds weigh about a million tonnes on average?",
	"Did you know sharks predate trees by roughly 50 million years on Earth?",
	"Did you know tardigrades can survive in outer space and endure temperatures from near absolute zero to 150°C?",
	"Did you know the Alpine swift holds the record for longest nonstop flight at over 200 days airborne?",
	"Did you know a Madagascar radiated tortoise lived to 188 years, the verified longest-lived land animal?",
	"Did you know only 5% of cheetah cubs survive to adulthood due to predators and disease?",
	"Did you know a tiger's rear legs remain standing even after death from their immense power?",
	"Did you know sheep can recognize and remember human faces for up to two years?",
	"Did you know koalas sleep up to 22 hours daily to digest their low-nutrient eucalyptus diet?",
	"Did you know Cuvier’s beaked whales hold their breath for over two hours while diving?",
	"Did you get the yogurt effect™?",
]

const PAUSE_SVG = '<svg viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="5" width="4" height="14" rx="1.2"/><rect x="14" y="5" width="4" height="14" rx="1.2"/></svg>'
const PLAY_SVG = '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M8 5.5v13a1 1 0 0 0 1.5.86l10.2-6.5a1 1 0 0 0 0-1.72L9.5 4.64A1 1 0 0 0 8 5.5z"/></svg>'

class GameApp {
	engine: GameEngine
	renderer: GameRenderer
	input: InputManager
	canvas: HTMLCanvasElement

	// State for UI
	dragShape: Shape | null = null
	dragPos: { x: number; y: number } | null = null

	ghostPos: { r: number; c: number } | null = null
	hoveredShapeIndex: number | null = null

	// Debug/testing flags
	private readonly DEBUG_SPAWN_POWERUP_ON_START = false
	private readonly DEBUG_ENABLE_POWERUP_KEYS = import.meta.env.DEV

	// Snap settings
	private readonly SNAP_THRESHOLD = 3

	// Clear streak (consecutive hands with clears; breaks after N placements without one)
	private streak: number = 0
	private movesSinceClear: number = 0
	private runBestStreak: number = 0

	// Status Face State
	private lastPlaceability: boolean[] = []
	private reliefUntil: number = 0
	private wasInPanicState: boolean = false
	private timerPanic: boolean = false
	private prevTimerPanic: boolean = false // tracks transition edge for haptics
	private handTimerRatio: number | null = null
	private firstBlockPlaced: boolean = false
	private chillMode: boolean = false

	// Tutorial State
	tutorialManager: TutorialManager

	// Pause & timers
	private isPaused: boolean = false
	private pauseStartedAt: number | null = null
	private lastPlacementX: number | null = null
	private lastPlacementY: number | null = null
	private isAutoSelecting: boolean = false
	private viewCursorPos: { x: number; y: number } = { x: 0, y: 0 }
	private getHandTimeLimit(): number {
		// Start at 12s, decrease by 100ms per hand, min 8s
		return Math.max(8000, 12000 - (this.engine.handGeneration - 1) * 100)
	}
	private handDeadline: number | null = null
	private lastHandGeneration: number = -1

	// Quote tracking
	private usedQuoteIndices: Set<number> = new Set()

	// High Score Tracking
	private priorBestScore: number = 0
	private highScoreNotificationShown: boolean = false

	// Device Detection
	private isMobile: boolean = false
	private lockedPointer!: LockedPointer
	/** Mouse/trackpad device where the locked pointer is offered. */
	private lockAvailable = false
	private lockPromptShown = false
	private gameOverActionsTimeout: any = null
	private gameSeed: number | null = null
	private runId: string | null = null
	/** Server-signed token for this run (proves when it started); needed to post its score. */
	private runToken: string | null = null
	private scoreSubmitted: boolean = false // Flag to prevent duplicate submissions
	private runInitialized: boolean = false // Prevent timer/start logic before the real run begins

	// Player Name UI elements
	private playerNameInput: HTMLInputElement | null = null
	private playerNameSubmissionContainer: HTMLDivElement | null = null
	private playerNameMissingContainer: HTMLDivElement | null = null
	private seeLeaderboardLink: HTMLAnchorElement | null = null
	private playerNameDisplay: HTMLDivElement | null = null
	private displayPlayerNameSpan: HTMLSpanElement | null = null
	private submitNameBtn: HTMLButtonElement | null = null
	private playerSuggestionsContainer: HTMLDivElement | null = null
	private playerSuggestionsList: HTMLDivElement | null = null

	// Leaderboard State
	private lastSubmittedEntry: { name: string; score: number } | null = null
	private contextualLeaderboardData: any = null

	// Public IP for consistent identification (especially IPv6)
	private clientPublicIp: string | null = null

	// Player suggestions cache
	private cachedPlayerSuggestions: Array<{ id: string; name: string; best_score: number; chill_best_score: number }> | null = null
	private remoteBestScore: number = 0
	private remoteChillBestScore: number = 0

	// Modals
	private settingsModal!: Modal
	private leaderboardModal!: Modal
	private gameOverModal!: Modal
	private pauseModal!: Modal
	private gameOverRevealRequested: boolean = false

	// Play limits: rolling daily + session (per device, see src/playLimit.ts)
	private playLimit = new PlayLimit()
	// Gentle break / bedtime nudges between games (src/nudge.ts)
	private nudges = new Nudges(this.playLimit)
	private nudgeTimer: any = null
	private showLimitToast: (text: string) => void = () => {}
	private limitLocked = false
	private limitDeferred = false
	private limitFirstCheck = true
	private limitForce = false
	private limitCheck: () => void = () => {}

	constructor() {
		this.displayVersion()

		// Dev Mode Visuals
		if (import.meta.env.DEV) {
			document.body.classList.add("dev-mode")
			document.getElementById("dev-indicator")?.classList.remove("hidden")
			document.getElementById("dev-controls-help")?.classList.remove("hidden")
			THEME.colors.background = "#1a0505" // Dark red to match CSS gradient
		}

		// Detect Mobile
		this.isMobile = /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(navigator.userAgent)
		const pauseInst = document.getElementById("pause-instruction")
		if (pauseInst) {
			pauseInst.textContent = this.isMobile ? "Tap anywhere to resume" : "Press Esc or P, or click anywhere, to resume"
		}

		this.canvas = document.getElementById("game-canvas") as HTMLCanvasElement
		const urlParams = new URLSearchParams(window.location.search)
		const seedParam = urlParams.get("seed")

		// Get references to player name UI elements
		this.playerNameInput = document.getElementById("player-name-input") as HTMLInputElement
		this.playerNameSubmissionContainer = document.getElementById("player-name-submission-container") as HTMLDivElement
		this.playerNameMissingContainer = document.getElementById("player-name-missing-container") as HTMLDivElement
		this.seeLeaderboardLink = document.getElementById("see-leaderboard-link") as HTMLAnchorElement
		this.playerNameDisplay = document.getElementById("player-name-display") as HTMLDivElement
		this.displayPlayerNameSpan = document.getElementById("display-player-name") as HTMLSpanElement
		this.submitNameBtn = document.getElementById("submit-name-btn") as HTMLButtonElement
		this.playerSuggestionsContainer = document.getElementById("player-suggestions-container") as HTMLDivElement
		this.playerSuggestionsList = document.getElementById("player-suggestions-list") as HTMLDivElement

		// Generate runId and seed using crypto.getRandomValues()
		this.runId = this.generateRunId()
		if (seedParam) {
			this.gameSeed = Number(seedParam)
		} else {
			this.gameSeed = this.generateSeed()
		}

		const seed = this.gameSeed
		this.engine = new GameEngine(seed)
		// The game starts immediately with a locally generated seed and runId.
		// These are used for score submission and must NOT reset or restart the current run.
		this.renderer = new GameRenderer(this.canvas)

		if (this.DEBUG_SPAWN_POWERUP_ON_START) {
			this.engine.spawnTestPowerup()
		}

		if (this.DEBUG_ENABLE_POWERUP_KEYS) {
			document.addEventListener("keydown", (e) => {
				// make sure not in a text input field
				const activeElement = document.activeElement
				if (activeElement && activeElement.tagName.toLowerCase() === "input") {
					return
				}
				const now = Date.now()
				switch (e.key.toLowerCase()) {
					case "1":
						this.engine.spawnPowerupOfType(PowerupType.BOMB_SMALL, now)
						break
					case "2":
						this.engine.spawnPowerupOfType(PowerupType.BOMB_MED, now)
						break
					case "3":
						this.engine.spawnPowerupOfType(PowerupType.BOMB_LARGE, now)
						break
					case "4":
						this.engine.spawnPowerupOfType(PowerupType.BOMB_MEGA, now)
						break
					case "k":
						this.endGame()
						break
					default:
						return
				}
				e.preventDefault()
			})
		}

		// Fetch public IP for robust identification (preferring IPv6)
		const fetchIp = async () => {
			if (PUBLIC) return
			try {
				// Try IPv6 specifically first
				let resp = await fetch("https://api6.ipify.org?format=json").catch(() => null)
				// Fallback to dual-stack
				if (!resp || !resp.ok) {
					resp = await fetch("https://api64.ipify.org?format=json")
				}
				const data = await resp.json()
				this.clientPublicIp = data.ip
				console.log("Public IP identified:", this.clientPublicIp)

				// NOW that we have the IP, perform the initial identity sync/check
				const name = localStorage.getItem("bp_player_name")
				if (name) {
					this.syncExistingPlayer()
				} else {
					this.fetchAndShowPlayerSuggestions(true) // true = fetchOnly
				}
			} catch (e) {
				console.warn("Failed to fetch public IP for identification fallback", e)
				// Production fallback: Try ID immediately if no name, even without public IP
				if (!localStorage.getItem("bp_player_name")) {
					this.fetchAndShowPlayerSuggestions(true) // true = fetchOnly
				}
			}
		}
		fetchIp()

		this.input = new InputManager(this.canvas, this.renderer, {
			onDragStart: this.onDragStart.bind(this),
			onDragMove: this.onDragMove.bind(this),
			onDragEnd: this.onDragEnd.bind(this),
			onPointerMove: this.onPointerMove.bind(this),
			getSnappedIndex: () => this.hoveredShapeIndex,
		})
		this.input.isMobile = this.isMobile
		mirrorCursorToMac(this.canvas)
		this.lockedPointer = new LockedPointer(this.canvas, this.renderer, {
			canPlay: () =>
				!this.isPaused &&
				!this.engine.isGameOver &&
				!this.settingsModal?.isVisible() &&
				!this.leaderboardModal?.isVisible() &&
				!this.gameOverModal?.isVisible(),
			shapesPresent: () => this.engine.currentShapes.map((s) => !!s),
			setSelected: (i) => (this.hoveredShapeIndex = i),
			onDragStart: (i) => this.onDragStart(i),
			onDragMove: (x, y) => this.onDragMove(x, y),
			onDragEnd: () => this.onDragEnd(-1, -1),
			isDragging: () => !!this.dragShape,
			takeOverDrag: () => {
				const st = this.input.dragState
				if (!st || !this.dragShape || !this.dragPos) return null
				this.input.cancelDrag()
				return { index: st.shapeIndex, x: this.dragPos.x, y: this.dragPos.y }
			},
			sensitivity: () => this.input.sensitivity,
			onLockLost: () => this.pauseGame(),
		})
		try {
			this.lockedPointer.enabled = localStorage.getItem("bp_pointer_lock") !== "false"
		} catch {}
		this.input.lock = this.lockedPointer

		this.loadHighScore()

		this.leaderboardModal = new Modal("leaderboard-modal", {
			onShow: () => this.pauseGame(),
			onClose: () => this.resumeGame(),
		})
		this.gameOverModal = new Modal("game-over-overlay", {
			closeOnOutsideClick: false,
			closeOnEsc: false,
		})
		this.pauseModal = new Modal("pause-overlay", {
			onShow: () => {
				this.isPaused = true
				this.pauseStartedAt = Date.now()
				// Clear any in-progress drag so resume is clean
				this.dragShape = null
				this.dragPos = null
				this.ghostPos = null
				const btn = document.getElementById("pause-btn")
				if (btn) btn.innerHTML = PLAY_SVG
				this.saveGameState()
			},
			onClose: () => {
				const now = Date.now()
				if (this.pauseStartedAt && this.handDeadline) {
					// Push deadline forward by the paused duration
					this.handDeadline += now - this.pauseStartedAt
				}
				this.isPaused = false
				this.pauseStartedAt = null
				const btn = document.getElementById("pause-btn")
				if (btn) btn.innerHTML = PAUSE_SVG
			},
		})

		this.bindControls()
		this.initSettings()
		this.initPlayLimit()

		// Load used quotes from localStorage
		const savedUsedQuotes = localStorage.getItem("bp_used_quotes")
		if (savedUsedQuotes) {
			try {
				const indices = JSON.parse(savedUsedQuotes) as number[]
				this.usedQuoteIndices = new Set(indices)
			} catch (e) {
				// If parsing fails, start fresh
				this.usedQuoteIndices = new Set()
			}
		}

		// Init Tutorial
		this.tutorialManager = new TutorialManager(
			this.engine,
			this.renderer,
			() => {
				if (!this.engine.isGameOver) this.restart()
			},
			() => {
				// Start timer when tutorial ends
				this.syncHandCountdown(Date.now())
			},
		)

		requestAnimationFrame(this.loop.bind(this))

		// Initial render
		const initialPlaceability = this.engine.currentShapes.map((s) => (s ? this.engine.canPlaceShape(s) : false))
		this.lastPlaceability = initialPlaceability // Init state
		this.renderer.draw(this.engine, this.engine, null, null, null, initialPlaceability, this.hoveredShapeIndex, Date.now(), this.handTimerRatio, this.timerPanic)
		this.positionTimerBars()

		// Start Tutorial if not completed
		if (!localStorage.getItem("bp_tutorial_completed")) {
			this.tutorialManager.start()
			void this.ensureRunToken()
		} else if (!this.loadGameState()) {
			// No saved state and tutorial already completed: start a fresh run
			this.startNewRun()
		} else {
			// If a game state was loaded, sync the countdown (it was stopped on save/pause)
			this.runInitialized = true
			this.firstBlockPlaced = true
			// Check submission status for the loaded game state's runId
			if (this.runId && localStorage.getItem(`bp_submitted_run_${this.runId}`)) {
				this.scoreSubmitted = true
			}
			this.syncHandCountdown(Date.now())
		}

		this.updateUI()
		this.updatePlayerNameUI()
		// Initial sync is now handled inside the fetchIp() async block above to ensure IP is available first
	}

	private async syncExistingPlayer() {
		const playerName = localStorage.getItem("bp_player_name")
		if (!playerName || playerName.trim() === "") return

		try {
			// Use apiFetch to ensure dev IP is sent
			const resp = await this.apiFetch("/api/players/sync", {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ name: playerName.trim(), deviceKey: this.deviceKey() }),
			})
			if (resp.ok) {
				const data = await resp.json()
				if (data.ok) {
					this.syncRemoteBestScore(data)
					console.log(`[syncExistingPlayer] Player successfully synced. Best: ${this.remoteBestScore}, Chill Best: ${this.remoteChillBestScore}`)
				}
			}
		} catch (e) {
			console.error("[syncExistingPlayer] Failed to sync player:", e)
		}
	}

	private syncRemoteBestScore(data: { best_score: number; chill_best_score: number }) {
		this.remoteBestScore = data.best_score || 0
		this.remoteChillBestScore = data.chill_best_score || 0

		const pb = this.chillMode ? this.remoteChillBestScore : this.remoteBestScore
		if (pb > this.engine.bestScore) {
			console.log(`[syncRemoteBestScore] Updating local best score from ${this.engine.bestScore} to remote PB ${pb}`)
			this.engine.bestScore = pb
			const key = this.chillMode ? "bp_best_score_chill" : "bp_best_score"
			localStorage.setItem(key, pb.toString())
			this.updateBestScoreDisplay()
		}
	}

	private updateBestScoreDisplay() {
		const el = document.getElementById("best-score")
		if (el) {
			el.textContent = this.engine.bestScore.toString()
		}
	}

	/**
	 * Wrapper for fetch that injects dev headers if needed
	 */
	private async apiFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
		// App Shack's public build: the game never talks to the server (no leaderboard, no names), see PUBLIC.
		if (PUBLIC) throw new TypeError("offline (App Shack public build)")
		if (this.clientPublicIp) {
			init = init || {}
			const headers = new Headers(init.headers || {})
			headers.set("x-client-public-ip", this.clientPublicIp)
			init.headers = headers
			console.log(`[apiFetch] Request to ${input.toString()} with client IP: ${this.clientPublicIp}`)
		}
		// In the native iOS app the page is served from capacitor://localhost, so relative
		// /api calls must go to the hosted backend.
		if (typeof input === "string" && input.startsWith("/api/") && location.protocol === "capacitor:") {
			input = "https://blockdoku.vercel.app" + input
		}
		return fetch(input, init)
	}

	displayVersion() {
		const el = document.getElementById("app-version")
		if (el) {
			el.textContent = `v${VERSION}`
		}
	}

	/** Random key that marks this device as the owner of its leaderboard name (kept forever). */
	private deviceKey(): string {
		let key = localStorage.getItem("bp_device_key")
		if (!key || !/^[A-Za-z0-9_-]{32,128}$/.test(key)) {
			key = this.generateRunId() + this.generateRunId() // 64 hex chars
			localStorage.setItem("bp_device_key", key)
		}
		return key
	}

	/** Asks the server to sign the current run (once per run); quietly retried at submit if offline. */
	private async ensureRunToken(): Promise<string | null> {
		const runId = this.runId
		if (!runId) return null
		if (this.runToken) return this.runToken
		try {
			const resp = await this.apiFetch(`/api/run/start?runId=${encodeURIComponent(runId)}`)
			if (!resp.ok) return null
			const data = await resp.json()
			if (this.runId !== runId || typeof data.runToken !== "string") return null
			this.runToken = data.runToken
			this.saveGameState()
			return this.runToken
		} catch {
			return null
		}
	}

	/**
	 * Generate a random runId using crypto.getRandomValues()
	 */
	private generateRunId(): string {
		const array = new Uint8Array(16)
		crypto.getRandomValues(array)
		// Convert to hex string
		return Array.from(array)
			.map((b) => b.toString(16).padStart(2, "0"))
			.join("")
	}

	/**
	 * Generate a random uint32 seed using crypto.getRandomValues()
	 */
	private generateSeed(): number {
		const array = new Uint32Array(1)
		crypto.getRandomValues(array)
		return array[0]
	}

	private getRandomUnusedQuote(): string {
		// If all quotes have been used, reset the pool
		if (this.usedQuoteIndices.size >= GAME_OVER_QUOTES.length) {
			this.usedQuoteIndices.clear()
		}

		// Get available quote indices
		const availableIndices: number[] = []
		for (let i = 0; i < GAME_OVER_QUOTES.length; i++) {
			if (!this.usedQuoteIndices.has(i)) {
				availableIndices.push(i)
			}
		}

		// Pick a random unused quote
		const randomIndex = availableIndices[Math.floor(Math.random() * availableIndices.length)]
		this.usedQuoteIndices.add(randomIndex)

		// Save to localStorage
		localStorage.setItem("bp_used_quotes", JSON.stringify(Array.from(this.usedQuoteIndices)))

		return GAME_OVER_QUOTES[randomIndex]
	}

	private updateSubmissionUI(state: "idle" | "submitting" | "success" | "error", message?: string) {
		const statusEl = document.getElementById("submission-status-message")
		const rankingEl = document.getElementById("leaderboard-ranking")

		if (this.submitNameBtn) {
			this.submitNameBtn.disabled = state === "submitting"
			if (state === "submitting") {
				this.submitNameBtn.innerHTML = '<span class="spinner"></span>'
				this.submitNameBtn.classList.add("btn-submitting")
			} else {
				this.submitNameBtn.textContent = "Submit"
				this.submitNameBtn.classList.remove("btn-submitting")
			}
		}

		switch (state) {
			case "idle":
				// Only show the container if we don't have a message (manual entry start)
				// or if we explicitly want to show it.
				// If we have a message, it's often a "Score not submitted" case which hides it.
				if (this.playerNameSubmissionContainer && !message) this.playerNameSubmissionContainer.classList.remove("hidden")
				if (statusEl) {
					if (message) {
						statusEl.textContent = message
						statusEl.classList.remove("hidden")
						// If we have a message in idle, it usually means name was set but score wasn't submitted
						// Hide suggestions in this case
						if (this.playerSuggestionsContainer) this.playerSuggestionsContainer.classList.add("hidden")
					} else {
						statusEl.textContent = ""
						statusEl.classList.add("hidden")
					}
				}
				if (rankingEl) {
					rankingEl.textContent = ""
					rankingEl.classList.add("hidden")
				}
				break
			case "submitting":
				if (this.playerNameSubmissionContainer) this.playerNameSubmissionContainer.classList.remove("hidden")
				if (this.playerSuggestionsContainer) this.playerSuggestionsContainer.classList.add("hidden")
				if (statusEl) {
					statusEl.textContent = "Submitting score..."
					statusEl.classList.remove("hidden")
				}
				if (rankingEl) {
					rankingEl.textContent = ""
					rankingEl.classList.add("hidden")
				}
				break
			case "success":
				if (this.playerNameSubmissionContainer) this.playerNameSubmissionContainer.classList.add("hidden")
				if (this.playerSuggestionsContainer) this.playerSuggestionsContainer.classList.add("hidden")
				if (statusEl) {
					statusEl.textContent = "Score submitted!"
					statusEl.classList.remove("hidden")
				}
				break
			case "error":
				if (this.playerNameSubmissionContainer) this.playerNameSubmissionContainer.classList.remove("hidden")
				// Show suggestions again on error in case they want to fix something
				if (this.playerSuggestionsContainer && !localStorage.getItem("bp_player_name")) {
					this.playerSuggestionsContainer.classList.remove("hidden")
				}
				if (statusEl) {
					statusEl.textContent = message || "Failed to submit score. You can try submitting again."
					statusEl.classList.remove("hidden")
				}
				if (rankingEl) {
					rankingEl.textContent = ""
					rankingEl.classList.add("hidden")
				}
				break
		}
	}

	bindControls() {
		// Prevent iOS Safari loupe/magnifier
		this.canvas.addEventListener("touchstart", (e) => e.preventDefault(), { passive: false })
		this.canvas.addEventListener("touchend", (e) => e.preventDefault(), { passive: false })
		this.canvas.addEventListener("touchcancel", (e) => e.preventDefault(), { passive: false })

		document.getElementById("restart-btn")?.addEventListener("click", () => {
			this.restart()
		})
		document.getElementById("pause-btn")?.addEventListener("click", () => {
			this.togglePause()
		})

		this.seeLeaderboardLink?.addEventListener("click", (e) => {
			e.preventDefault()
			this.openLeaderboard()
		})

		// New event listener for player name input
		this.playerNameInput?.addEventListener("input", () => {
			if (this.playerNameInput) {
				const playerName = this.playerNameInput.value.trim()
				// Save player name to localStorage immediately
				localStorage.setItem("bp_player_name", playerName)
			}
		})

		const handleNameSubmission = () => {
			if (this.playerNameInput) {
				const playerName = this.playerNameInput.value.trim()
				if (playerName !== "" && this.engine.isGameOver && !this.scoreSubmitted) {
					this.playerNameMissingContainer?.classList.add("hidden")
					this.syncExistingPlayer()
					// Re-check PB and submit
					const contextPromise = this.fetchContextualLeaderboard(this.engine.score)
					this.checkPBAndSubmit(this.engine.score, playerName, contextPromise, true)
				}
			}
		}

		this.submitNameBtn?.addEventListener("click", () => {
			handleNameSubmission()
		})

		this.playerNameInput?.addEventListener("keydown", (e) => {
			if (e.key === "Enter") {
				handleNameSubmission()
			}
		})

		document.getElementById("leaderboard-header-btn")?.addEventListener("click", () => {
			this.openLeaderboard()
		})

		document.getElementById("leaderboard-gameover-btn")?.addEventListener("click", () => {
			this.openLeaderboard()
		})

		document.getElementById("show-full-leaderboard-btn")?.addEventListener("click", () => {
			this.openLeaderboard()
		})

		document.getElementById("pause-overlay")?.addEventListener("click", () => {
			this.resumeGame()
		})

		document.getElementById("leaderboard-close-btn")?.addEventListener("click", () => {
			this.closeLeaderboard()
		})
		document.addEventListener("keydown", (e) => {
			// make sure not in a text input field
			const activeElement = document.activeElement
			if (activeElement && activeElement.tagName.toLowerCase() === "input") {
				return
			}
			if (e.key === "r" && !e.metaKey && !e.ctrlKey && !e.altKey) {
				this.restart()
				e.preventDefault()
				return
			}
			// Space never pauses. With the locked pointer it picks up / puts down (repeats ignored);
			// before the lock is taken it takes it, same as clicking the board.
			if (e.key === " ") {
				e.preventDefault()
				if (e.repeat) return
				if (this.lockedPointer.locked) this.lockedPointer.key(true)
				else if (this.lockAvailable && this.lockedPointer.waiting) this.lockedPointer.engageFromKey()
				return
			}
			const slot = { z: 0, x: 1, c: 2 }[e.key.toLowerCase()]
			if (slot !== undefined && !e.metaKey && !e.ctrlKey && !e.altKey && this.lockedPointer.selectSlot(slot)) {
				e.preventDefault()
				return
			}
			if (e.key === "Escape" || e.key === "p") {
				// Don't toggle pause if any modal is open
				if (this.settingsModal.isVisible() || this.leaderboardModal.isVisible() || this.gameOverModal.isVisible() || this.pauseModal.isVisible()) {
					return
				}
				e.preventDefault()
				this.togglePause()
			}
		})

		document.addEventListener("keyup", (e) => {
			if (e.key === " " && this.lockedPointer.locked) {
				e.preventDefault()
				this.lockedPointer.key(false)
			}
		})

		// pause on focus lost
		window.addEventListener("blur", () => {
			console.log("blur")
			if (SHOTS) return
			if (!this.tutorialManager.isActive) {
				if (this.engine.isGameOver) {
					this.saveGameState()
				} else {
					this.pauseGame()
				}
			}
		})

		// when document.visibilityState === "hidden", pause game
		document.addEventListener("visibilitychange", () => {
			console.log("visibilitychange")
			if (document.visibilityState === "hidden" && !this.tutorialManager.isActive && !SHOTS) {
				this.pauseGame()
			}
		})
	}

	initSettings() {
		const settingsBtn = document.getElementById("settings-btn")
		const closeBtn = document.getElementById("close-settings-btn")
		const slider = document.getElementById("sensitivity-slider") as HTMLInputElement
		const valDisplay = document.getElementById("sensitivity-value")
		const chillToggle = document.getElementById("chill-mode-toggle") as HTMLInputElement

		this.settingsModal = new Modal("settings-modal", {
			onShow: () => this.pauseGame(),
			onClose: () => this.resumeGame(),
		})

		// Load saved sensitivity
		const savedSens = localStorage.getItem("bp_sensitivity")
		const initialSens = savedSens ? parseFloat(savedSens) : 1.0

		// Apply
		this.input.sensitivity = initialSens
		if (slider) slider.value = initialSens.toString()
		if (valDisplay) valDisplay.textContent = initialSens.toFixed(1)

		// Load chill mode
		this.chillMode = localStorage.getItem("bp_chill_mode") === "true"
		if (chillToggle) {
			chillToggle.checked = this.chillMode
			chillToggle.addEventListener("change", (e) => {
				this.chillMode = (e.target as HTMLInputElement).checked
				localStorage.setItem("bp_chill_mode", this.chillMode.toString())
				this.engine.chillMode = this.chillMode
				this.restart()
			})
		}

		// Events
		// Sound + haptics
		const soundToggle = document.getElementById("sound-toggle") as HTMLInputElement | null
		const volSlider = document.getElementById("volume-slider") as HTMLInputElement | null
		const volValue = document.getElementById("volume-value")
		const volRow = document.getElementById("volume-row")
		const hapticsToggle = document.getElementById("haptics-toggle") as HTMLInputElement | null
		const soundBtn = document.getElementById("sound-btn")
		const syncSoundUI = () => {
			if (soundToggle) soundToggle.checked = sound.enabled
			if (volSlider) volSlider.value = String(sound.volume)
			if (volValue) volValue.textContent = `${Math.round(sound.volume * 100)}%`
			volRow?.classList.toggle("disabled", !sound.enabled)
			if (volSlider) volSlider.disabled = !sound.enabled
			soundBtn?.classList.toggle("muted", !sound.enabled)
			soundBtn?.setAttribute("aria-pressed", String(!sound.enabled))
		}
		const toggleSound = () => {
			sound.enabled = !sound.enabled
			syncSoundUI()
			if (sound.enabled) sound.preview()
		}
		syncSoundUI()
		soundToggle?.addEventListener("change", () => {
			sound.enabled = soundToggle.checked
			syncSoundUI()
			if (sound.enabled) sound.preview()
		})
		volSlider?.addEventListener("input", () => {
			sound.volume = parseFloat(volSlider.value)
			syncSoundUI()
		})
		volSlider?.addEventListener("change", () => sound.preview())
		soundBtn?.addEventListener("click", toggleSound)
		document.addEventListener("keydown", (e) => {
			if (e.key.toLowerCase() !== "m" || e.metaKey || e.ctrlKey || e.altKey) return
			if ((document.activeElement as HTMLElement | null)?.tagName === "INPUT" && (document.activeElement as HTMLInputElement).type === "text") return
			toggleSound()
		})
		// Locked pointer: only where there's a mouse or trackpad.
		const lockToggle = document.getElementById("pointer-lock-toggle") as HTMLInputElement | null
		if (!this.isMobile && matchMedia("(pointer: fine)").matches) {
			this.lockAvailable = true
			document.getElementById("pointer-lock-row")?.classList.remove("hidden")
			document.getElementById("pause-lock-hint")?.classList.toggle("hidden", !this.lockedPointer.enabled)
		}
		if (lockToggle) {
			lockToggle.checked = this.lockedPointer.enabled
			lockToggle.addEventListener("change", () => {
				this.lockedPointer.enabled = lockToggle.checked
				document.getElementById("pause-lock-hint")?.classList.toggle("hidden", !lockToggle.checked)
				if (!lockToggle.checked) this.lockedPointer.release()
				try {
					localStorage.setItem("bp_pointer_lock", String(lockToggle.checked))
				} catch {}
			})
		}
		if (!haptics.available) document.getElementById("haptics-row")?.classList.add("hidden")
		window.addEventListener("haptics-available", () => document.getElementById("haptics-row")?.classList.remove("hidden"))
		if (hapticsToggle) {
			hapticsToggle.checked = haptics.enabled
			hapticsToggle.addEventListener("change", () => {
				haptics.enabled = hapticsToggle.checked
				if (haptics.enabled) haptics.place(0)
			})
		}

		settingsBtn?.addEventListener("click", () => {
			this.settingsModal.show()
		})

		closeBtn?.addEventListener("click", () => {
			this.settingsModal.hide()
		})

		slider?.addEventListener("input", (e) => {
			const val = parseFloat((e.target as HTMLInputElement).value)
			this.input.sensitivity = val
			if (valDisplay) valDisplay.textContent = val.toFixed(1)
			localStorage.setItem("bp_sensitivity", val.toString())
		})

		// Clear Cache
		const clearCacheBtn = document.getElementById("clear-cache-btn")
		clearCacheBtn?.addEventListener("click", async () => {
			if (confirm("This will clear all game data and cached files. Reload now?")) {
				// 1. Unregister Service Workers
				if ("serviceWorker" in navigator) {
					const registrations = await navigator.serviceWorker.getRegistrations()
					for (const registration of registrations) {
						await registration.unregister()
					}
				}

				// 2. Clear Caches
				if ("caches" in window) {
					const keys = await caches.keys()
					await Promise.all(keys.map((key) => caches.delete(key)))
				}

				// 3. Clear Local Storage (Reset game state completely)
				localStorage.clear()

				// 4. Force Reload
				// 4. Force Reload with cache busting
				const url = new URL(window.location.href)
				url.searchParams.set("t", Date.now().toString())
				window.location.href = url.toString()
			}
		})
	}

	private initPlayLimit() {
		const limit = this.playLimit
		const overlay = document.getElementById("limit-overlay")
		const toggle = document.getElementById("limit-toggle") as HTMLInputElement | null
		const hint = document.getElementById("limit-hint")
		const toast = document.getElementById("limit-toast")

		const syncHint = () => {
			if (!hint) return
			const base = limit.describe()
			hint.textContent = limit.enabled ? `${base} · ${formatDuration(limit.playedMs())} played in the last ${limit.windowText()}` : base
		}
		if (toggle) {
			toggle.checked = limit.enabled
			toggle.addEventListener("change", () => {
				if (!toggle.checked && !confirm("Turn off the hard daily limit? You'll still get a gentle reminder.")) {
					toggle.checked = true
					return
				}
				limit.enabled = toggle.checked
				syncHint()
				check()
			})
		}
		syncHint()
		document.getElementById("settings-btn")?.addEventListener("click", syncHint)

		let toastTimer: any = null
		const showToast = (text: string) => {
			if (!toast) return
			toast.textContent = text
			toast.classList.remove("hidden", "fade")
			clearTimeout(toastTimer)
			toastTimer = setTimeout(() => {
				toast.classList.add("fade")
				toastTimer = setTimeout(() => toast.classList.add("hidden"), 700)
			}, 4000)
		}
		this.showLimitToast = showToast
		this.initNudgeCard()

		const check = () => {
			const now = new Date()
			if (toggle && toggle.checked !== limit.enabled) toggle.checked = limit.enabled
			const active =
				document.visibilityState === "visible" && !this.isPaused && !this.engine.isGameOver && !this.limitLocked
			limit.tick(active, now)
			const st = limit.state(now)
			if (st.locked) {
				// Never stop a game mid-run (Matt, 2026-11-23): a run in progress, or its game-over
				// screen, plays out; the lock lands when the next game would start (restart()) or on launch.
				const landsNow = lockLandsNow({
					firstCheck: this.limitFirstCheck,
					nextGameStarting: this.limitForce,
					alreadyLocked: this.limitLocked,
					midGame: this.firstBlockPlaced || this.engine.isGameOver,
				})
				if (!landsNow) {
					if (!this.limitDeferred) {
						this.limitDeferred = true
						showToast(
							st.reason === "promise"
								? "That was your one more game. Nice."
								: `That's your ${formatDuration(limit.dailyMs)} for the day: finish this game`
						)
					}
					this.limitFirstCheck = false
					return
				}
				if (!this.limitLocked) {
					this.limitLocked = true
					this.limitForce = false
					this.limitDeferred = false
					this.dragShape = null
					this.dragPos = null
					this.ghostPos = null
					this.lockedPointer?.release()
					this.settingsModal?.hide()
					this.leaderboardModal?.hide()
					this.hideNudge()
					this.pauseGame()
					this.saveGameState()
					overlay?.classList.remove("hidden")
				}
				const promise = st.reason === "promise"
				overlay?.setAttribute("data-reason", st.reason)
				const title = document.getElementById("limit-title")
				if (title) title.textContent = promise ? "You said one more" : "That's plenty for today"
				const msg = document.getElementById("limit-message")
				if (msg)
					msg.textContent = promise
						? "And you kept it. Go do something nice; the blocks will\u00a0wait."
						: `You've played ${formatDuration(limit.dailyMs)} in the last ${limit.windowText(true)}. Nice work.`
				const time = document.getElementById("limit-reopen-time")
				if (time) time.textContent = formatClock(st.reopenAt)
				const inEl = document.getElementById("limit-reopen-in")
				const sameDay = st.reopenAt.toDateString() === now.toDateString()
				if (inEl) inEl.textContent = `${sameDay ? "today" : "tomorrow"}, in ${formatDuration(st.reopenAt.getTime() - now.getTime())}`
				return
			}
			this.limitFirstCheck = false
			this.limitDeferred = false
			this.limitForce = false
			if (this.limitLocked) {
				// Lock lifted while the app was open: drop back to the pause screen, one tap resumes.
				this.limitLocked = false
				overlay?.classList.add("hidden")
			}
			if (limit.enabled && limit.shouldWarn(now)) showToast(`${formatDuration(st.remainingMs)} of Don Blocko left for the day`)
		}
		this.limitCheck = check
		// First check after the constructor finishes: locking needs the rest of the game set up
		// (opening the app while locked crashed startup when this ran inline).
		setTimeout(check, 0)
		setInterval(check, 1000)
		document.addEventListener("visibilitychange", check)
	}

	/** A run just ended: keep a "one more game" promise, or show a nudge if one is due. */
	private onGameEnded() {
		if (this.playLimit.promise === "playing") {
			this.playLimit.keepPromise()
			this.limitCheck() // deferred: the lock lands when they tap Try Again (they see their score first)
			return
		}
		clearTimeout(this.nudgeTimer)
		// Let the game-over screen land first.
		this.nudgeTimer = setTimeout(() => {
			if (!this.engine.isGameOver || this.limitLocked || this.limitDeferred) return
			const kind = this.nudges.due()
			if (kind) this.showNudge(kind)
		}, 1400)
	}

	private nudgeKind: NudgeKind = "break"

	private showNudge(kind: NudgeKind) {
		const card = document.getElementById("nudge-card")
		if (!card) return
		this.nudgeKind = kind
		this.nudges.shown(kind)
		this.setNudgeStep("ask")
		card.classList.remove("hidden")
	}

	private hideNudge() {
		clearTimeout(this.nudgeTimer)
		document.getElementById("nudge-card")?.classList.add("hidden")
	}

	private setNudgeStep(step: "ask" | "hold") {
		const card = document.getElementById("nudge-card")
		const title = document.getElementById("nudge-title")
		const msg = document.getElementById("nudge-message")
		const primary = document.getElementById("nudge-primary")
		const secondary = document.getElementById("nudge-secondary")
		if (!card || !title || !msg || !primary || !secondary) return
		card.setAttribute("data-step", step)
		card.setAttribute("data-kind", this.nudgeKind)
		const nb = (t: string) => t.replace(/ (\S+)$/, "\u00a0$1") // no lone last word
		if (this.nudgeKind === "daily" && step === "ask") {
			title.textContent = `That's ${formatDuration(this.playLimit.dailyMs)} today`
			msg.textContent = nb(this.playLimit.chosen
				? `You've played ${formatDuration(this.playLimit.dailyMs)} in the last ${this.playLimit.windowText(true)}. Maybe call it a day?`
				: `You've played ${formatDuration(this.playLimit.dailyMs)} in the last ${this.playLimit.windowText(true)}. Want a gentle reminder like this, or a hard limit?`)
			primary.textContent = this.playLimit.chosen ? "Call it a day" : "Just remind me"
			secondary.textContent = this.playLimit.chosen ? "One more game" : `Hold me to ${formatDuration(this.playLimit.dailyMs)} a day`
			return
		}
		if (step === "hold") {
			title.textContent = "Want me to hold you to that?"
			const h = this.playLimit.holdMs / 3_600_000
			const hold = Number.isInteger(h) ? `${h} hour${h === 1 ? "" : "s"}` : formatDuration(this.playLimit.holdMs)
			msg.textContent = nb(`You get one more game, then Don Blocko closes for ${hold}.`)
			primary.textContent = "Hold me to it"
			secondary.textContent = "No, just one more"
			return
		}
		const played = formatDuration(this.playLimit.sessionPlayedMs())
		if (this.nudgeKind === "bedtime") {
			title.textContent = "It's getting late"
			msg.textContent = nb(`It's ${formatClock(new Date())}. Sleep is good for high scores too.`)
			primary.textContent = "Head to bed"
		} else {
			title.textContent = "Time for a little break?"
			msg.textContent = nb(`You've played ${played} in a row. Stretch, get some water, rest your eyes for a bit.`)
			primary.textContent = "Take a break"
		}
		secondary.textContent = "One more game"
	}

	private initNudgeCard() {
		const card = document.getElementById("nudge-card")
		const toggle = document.getElementById("nudge-toggle") as HTMLInputElement | null
		if (toggle) {
			toggle.checked = this.nudges.enabled
			toggle.addEventListener("change", () => (this.nudges.enabled = toggle.checked))
			document.getElementById("settings-btn")?.addEventListener("click", () => (toggle.checked = this.nudges.enabled))
		}
		document.getElementById("nudge-primary")?.addEventListener("click", () => {
			if (this.nudgeKind === "daily" && card?.getAttribute("data-step") === "ask" && !this.playLimit.chosen) {
				this.playLimit.enabled = false // "Just remind me": remembered, no lock
				this.hideNudge()
				this.showLimitToast("Got it. Just reminders. You can switch to a hard limit in Settings.")
				return
			}
			if (card?.getAttribute("data-step") === "hold") {
				this.playLimit.promise = "armed"
				this.hideNudge()
				this.showLimitToast("Deal. One more game, then a break.")
				return
			}
			this.hideNudge()
			this.showLimitToast(this.nudgeKind === "bedtime" ? "Good night. Your best score will keep." : "Good call. See you in a bit.")
		})
		document.getElementById("nudge-secondary")?.addEventListener("click", () => {
			if (card?.getAttribute("data-step") === "hold") {
				this.hideNudge()
				return
			}
			if (this.nudgeKind === "daily" && !this.playLimit.chosen) {
				// "Hold me to 2 h a day": hard lock from now on; it lands at the next game.
				this.playLimit.enabled = true
				this.hideNudge()
				const t = document.getElementById("limit-toggle") as HTMLInputElement | null
				if (t) t.checked = true
				this.limitCheck()
				return
			}
			this.setNudgeStep("hold")
		})
		document.getElementById("nudge-never")?.addEventListener("click", () => {
			this.nudges.enabled = false
			if (!this.playLimit.chosen) this.playLimit.enabled = false // answers the daily question too: no lock
			if (toggle) toggle.checked = false
			this.hideNudge()
			this.showLimitToast("Got it. You can turn nudges back on in Settings.")
		})
	}

	restart() {
		this.hideNudge()
		// "One more game" promise: quitting the promised game early counts as that game.
		const promise = this.playLimit.promise
		if (promise === "playing" && this.firstBlockPlaced && !this.engine.isGameOver) {
			this.playLimit.keepPromise()
			this.limitDeferred = true
		} else if (promise === "armed") {
			this.playLimit.promise = "playing"
			this.showLimitToast("One more game. Make it count.")
		}
		// A deferred play-limit lock lands here: once the fresh board is set up, check again (before any move).
		if (this.limitDeferred) {
			this.limitForce = true
			queueMicrotask(() => this.limitCheck())
		}
		// Clear pause state and timer
		if (this.isPaused) {
			this.resumeGame()
		}
		this.handDeadline = null
		this.lastHandGeneration = -1
		this.timerPanic = false

		if (this.gameOverActionsTimeout) {
			clearTimeout(this.gameOverActionsTimeout)
			this.gameOverActionsTimeout = null
		}

		if (this.tutorialManager.isActive) {
			this.tutorialManager["endTutorial"]() // Accessing private valid in runtime but TS might complain? Main is TS.
			// Wait, endTutorial is private in TutorialManager?
			// I should make it public or use a public 'skip' method.
			// I'll check my TutorialManager code.
			// It was private. I should have made it public or 'skip'.
			// I'll just rely on the 'Skip' button for now?
			// Or force it. 'onComplete' calls restart.
			// I can't call endTutorial if private.
			// I'll edit TutorialManager to make 'endTutorial' public or add 'skip'.
			// Assume I fix TutorialManager first.
			return
		}

		localStorage.removeItem("bp_save_state")
		// Clear previous run's submission status from localStorage
		if (this.runId) {
			localStorage.removeItem(`bp_submitted_run_${this.runId}`)
		}
		this.scoreSubmitted = false // Reset submission state
		this.loadHighScore() // Load high score into the new engine
		this.dragShape = null
		this.dragPos = null

		// Reset status face state
		this.wasInPanicState = false
		this.reliefUntil = 0
		this.lastPlaceability = []

		this.gameOverModal.hide()
		document.getElementById("mini-leaderboard-container")?.classList.add("hidden")
		document.getElementById("highscore-notification")?.classList.add("hidden")
		document.getElementById("game-over-highscore-label")?.classList.add("hidden")
		document.getElementById("submission-status-message")?.classList.add("hidden")
		this.playerNameMissingContainer?.classList.add("hidden")

		// Set prior best score to current best for the new session
		this.priorBestScore = this.engine.bestScore
		this.highScoreNotificationShown = false

		// Start a fresh run (resets engine.isGameOver) before updating the UI.
		// Note: startNewRun is async; don't immediately call updateUI() here because
		// the engine may still be in a game-over state synchronously, which would
		// cause updateUI() to re-show the game-over overlay. The render loop and
		// subsequent state changes will naturally drive the UI.
		this.startNewRun()
		this.updatePlayerNameUI() // Ensure player name UI is updated on restart
	}

	loadHighScore() {
		const key = this.chillMode ? "bp_best_score_chill" : "bp_best_score"
		const best = localStorage.getItem(key)
		if (best) this.engine.bestScore = parseInt(best, 10)
		else this.engine.bestScore = 0
		this.updateBestScoreDisplay()
	}

	saveHighScore() {
		if (this.engine.score > this.engine.bestScore) {
			this.engine.bestScore = this.engine.score
			const key = this.chillMode ? "bp_best_score_chill" : "bp_best_score"
			localStorage.setItem(key, this.engine.score.toString())
			this.updateBestScoreDisplay()
		}
	}

	saveGameState() {
		// Don't save if in tutorial (saving game over state is allowed)
		if (this.tutorialManager.isActive) {
			return
		}

		const state: SavedAppState = {
			engine: this.engine.serialize(),
			isPaused: this.isPaused,
			pauseStartedAt: this.pauseStartedAt,
			handDeadline: this.handDeadline,
			lastHandGeneration: this.lastHandGeneration,
			timerPanic: this.timerPanic,
			timestamp: Date.now(),
			priorBestScore: this.priorBestScore,
			highScoreNotificationShown: this.highScoreNotificationShown,
			runId: this.runId!, // Save the current runId (assert non-null)
			runToken: this.runToken,
			scoreSubmitted: this.scoreSubmitted,
			chillMode: this.chillMode,
			streak: { s: this.streak, m: this.movesSinceClear, b: this.runBestStreak },
		} as SavedAppState & { streak: { s: number; m: number; b: number } }

		localStorage.setItem("bp_save_state", JSON.stringify(state))
	}

	loadGameState(): boolean {
		const json = localStorage.getItem("bp_save_state")
		if (!json) return false

		try {
			const state = JSON.parse(json) as SavedAppState
			const now = Date.now()
			const shift = now - state.timestamp

			// Restore Engine
			this.engine.deserialize(state.engine)
			this.engine.shiftTime(shift)

			// Restore App State
			this.isPaused = state.isPaused
			this.pauseStartedAt = state.pauseStartedAt ? state.pauseStartedAt + shift : null
			this.handDeadline = state.handDeadline ? state.handDeadline + shift : null
			this.lastHandGeneration = state.lastHandGeneration
			this.timerPanic = state.timerPanic

			this.priorBestScore = state.priorBestScore ?? this.engine.bestScore
			this.highScoreNotificationShown = state.highScoreNotificationShown ?? false
			this.runId = state.runId // Restore runId from saved state
			this.runToken = (state as any).runToken ?? null
			if (!this.runToken) void this.ensureRunToken()

			// Restore scoreSubmitted from state OR check localStorage for redundancy
			this.scoreSubmitted = state.scoreSubmitted ?? false
			if (!this.scoreSubmitted && this.runId && localStorage.getItem(`bp_submitted_run_${this.runId}`)) {
				this.scoreSubmitted = true
			}

			console.log(`[loadGameState] runId: ${this.runId}, scoreSubmitted: ${this.scoreSubmitted}`)

			const st = (state as any).streak
			if (st) {
				this.streak = st.s || 0
				this.movesSinceClear = st.m || 0
				this.runBestStreak = st.b || 0
				this.updateStreakBadge()
			}
			this.chillMode = state.chillMode ?? false
			this.engine.chillMode = this.chillMode

			// If checking paused state, ensure UI reflects it
			if (this.isPaused) {
				this.pauseModal.show()
			}

			// Ensure used quotes are synced if engine changed seed?
			// No, used quotes are separate.

			// Update UI
			this.updateUI()
			this.updatePlayerNameUI() // Also update player name UI on load

			return true
		} catch (e) {
			console.error("Failed to load game state", e)
			return false
		}
	}

	private async attemptScoreSubmission(): Promise<void> {
		console.log(`[attemptScoreSubmission] scoreSubmitted: ${this.scoreSubmitted}`)
		if (this.scoreSubmitted) {
			this.updateSubmissionUI("success")
			return
		}
		if (this.engine.score <= 0) {
			return
		}

		// Ensure we have a player name before proceeding.
		const playerName = localStorage.getItem("bp_player_name")
		if (!playerName || playerName.trim() === "") {
			console.error("No player name found. Aborting score submission.")
			this.updateSubmissionUI("idle", "Please enter a player name before submitting.")
			return
		}

		// Update UI immediately to provide feedback
		this.updateSubmissionUI("submitting")

		this.submitScoreToLeaderboard(playerName.trim(), true)
	}

	// --- LEADERBOARD INTEGRATION ---
	// Note: No longer fetching runToken from server. runId and seed are generated client-side.

	private openLeaderboard() {
		this.leaderboardModal.show()
		this.fetchAndRenderLeaderboard()
	}

	private closeLeaderboard() {
		this.leaderboardModal.hide()
	}

	private async fetchLeaderboardScores(): Promise<Array<{ name: string; score: number }>> {
		try {
			const mode = this.chillMode ? "chill" : "normal"
			const resp = await this.apiFetch(`/api/leaderboard?limit=100&mode=${mode}`)
			if (!resp.ok) {
				throw new Error(`Leaderboard request failed with status ${resp.status}`)
			}
			const data: any = await resp.json()
			const verified = Array.isArray(data?.verified) ? data.verified : []
			return verified
		} catch (e) {
			console.error("Failed to fetch leaderboard scores:", e)
			return []
		}
	}

	private async fetchAndRenderLeaderboard() {
		const loadingEl = document.getElementById("leaderboard-loading")
		const errorEl = document.getElementById("leaderboard-error")
		const verifiedList = document.getElementById("leaderboard-verified-list")

		if (!verifiedList) return

		verifiedList.innerHTML = ""

		if (errorEl) {
			errorEl.textContent = ""
			errorEl.classList.add("hidden")
			errorEl.classList.remove("error")
		}
		if (loadingEl) {
			loadingEl.classList.remove("hidden")
		}

		try {
			const mode = this.chillMode ? "chill" : "normal"
			const titleEl = document.querySelector("#leaderboard-modal h2")
			if (titleEl) {
				titleEl.textContent = `Leaderboard (${this.chillMode ? "Chill" : "Normal"})`
			}

			const resp = await this.apiFetch(`/api/leaderboard?limit=100&mode=${mode}`)
			if (!resp.ok) {
				throw new Error(`Leaderboard request failed with status ${resp.status}`)
			}
			const data: any = await resp.json()

			const verified = Array.isArray(data?.verified) ? data.verified : []

			const self = this.lastSubmittedEntry

			verified.forEach((entry: any, index: number) => {
				const li = document.createElement("li")
				const isSelf = self && entry.name === self.name && entry.score === self.score
				if (isSelf) li.classList.add("leaderboard-self")

				const rankSpan = document.createElement("span")
				rankSpan.className = "leaderboard-rank"
				rankSpan.textContent = String(index + 1)

				const nameSpan = document.createElement("span")
				nameSpan.className = "leaderboard-name"
				nameSpan.textContent = entry.name ?? "???"

				const scoreSpan = document.createElement("span")
				scoreSpan.className = "leaderboard-score"
				scoreSpan.textContent = String(entry.score ?? 0)

				li.appendChild(rankSpan)
				li.appendChild(nameSpan)
				li.appendChild(scoreSpan)
				verifiedList.appendChild(li)
			})

			this.updateRankingSummaryFromData(verified)

			// Scroll to self-submitted entry if found
			const selfEntryEl = verifiedList.querySelector(".leaderboard-self")
			if (selfEntryEl) {
				selfEntryEl.scrollIntoView({ behavior: "smooth", block: "center" })
			}
		} catch (e) {
			console.error("Failed to fetch leaderboard:", e)
			if (errorEl) {
				errorEl.textContent = "Leaderboard is currently unavailable. Please try again later."
				errorEl.classList.remove("hidden")
				errorEl.classList.add("error")
			}
		} finally {
			if (loadingEl) {
				loadingEl.classList.add("hidden")
			}
		}
	}

	private updateRankingSummaryFromData(verified: any[]) {
		const el = document.getElementById("leaderboard-ranking")
		if (!el) return

		const self = this.lastSubmittedEntry
		if (!self) {
			el.textContent = ""
			el.classList.add("hidden")
			return
		}

		const idx = verified.findIndex((e) => e.name === self.name && e.score === self.score)
		if (idx >= 0) {
			const rank = idx + 1
			el.textContent = `Your rank: #${rank} out of ${verified.length} shown.`
			el.classList.remove("hidden")
			return
		}

		el.textContent = ""
		el.classList.add("hidden")
	}

	private async submitScoreToLeaderboard(name: string, showImmediately: boolean = true): Promise<void> {
		if (!this.runId || this.gameSeed === null || this.scoreSubmitted) {
			console.warn("Cannot submit score: runId or seed is missing, or score already submitted. Aborting.")
			return
		}

		this.scoreSubmitted = true

		const runId = this.runId
		const seed = this.gameSeed
		// Do NOT clear scoreSubmitted.

		try {
			const payload = {
				runId: runId,
				name: name,
				score: this.engine.score,
				mode: this.chillMode ? "chill" : "normal",
				runToken: await this.ensureRunToken(),
				deviceKey: this.deviceKey(),
			}

			const response = await this.apiFetch("/api/leaderboard/submit", {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify(payload),
			})

			const status = response.status
			const url = response.url
			const contentType = response.headers.get("content-type") || ""

			let rawBody: string | null = null
			let data: any = null

			try {
				// Always read as text first so we can safely inspect/log even if it's not JSON.
				rawBody = await response.text()
				if (contentType.includes("application/json")) {
					try {
						data = JSON.parse(rawBody)
					} catch (jsonErr) {
						console.error("[Score Submit] Failed to parse JSON response:", jsonErr, {
							status,
							url,
							contentType,
							rawBodySnippet: rawBody.slice(0, 200),
						})
					}
				}
			} catch (readErr) {
				console.error("[Score Submit] Failed to read response body:", readErr, {
					status,
					url,
					contentType,
				})
			}

			if (response.ok) {
				// Mark as submitted in localStorage immediately for redundancy
				localStorage.setItem(`bp_submitted_run_${runId}`, "true")
				this.scoreSubmitted = true
				this.saveGameState() // Save state with scoreSubmitted: true

				if (data && typeof data === "object") {
					if (data.status === "NOT_PERSONAL_BEST") {
						this.updateSubmissionUI("idle", "Not a personal best.")
						const submissionContainer = document.getElementById("player-name-submission-container")
						if (submissionContainer) submissionContainer.classList.add("hidden")
						return
					}

					const entry = (data as any).entry
					if (entry && typeof entry === "object") {
						this.lastSubmittedEntry = {
							name: String((entry as any).name ?? name),
							score: Number((entry as any).score ?? this.engine.score),
						}
					} else {
						this.lastSubmittedEntry = {
							name,
							score: this.engine.score,
						}
					}
				} else {
					this.lastSubmittedEntry = {
						name,
						score: this.engine.score,
					}
				}
				this.updateSubmissionUI("success")

				// Update local remote best score record
				if (this.chillMode) {
					this.remoteChillBestScore = Math.max(this.remoteChillBestScore, name === String((data as any).entry?.name ?? name) ? Number((data as any).entry?.score ?? this.engine.score) : 0)
				} else {
					this.remoteBestScore = Math.max(this.remoteBestScore, name === String((data as any).entry?.name ?? name) ? Number((data as any).entry?.score ?? this.engine.score) : 0)
				}

				if (showImmediately) {
					// Hide submission UI
					const submissionContainer = document.getElementById("player-name-submission-container")
					const submissionActions = document.getElementById("game-over-submission-actions")
					const statusContainer = document.getElementById("leaderboard-status-container")
					if (submissionContainer) submissionContainer.classList.add("hidden")
					if (submissionActions) submissionActions.classList.add("hidden")
					if (statusContainer) statusContainer.classList.add("hidden")

					// If we already have context data, it might be slightly stale now that we've submitted.
					// However, for the mini-leaderboard, we can usually just re-render with the 'isSelf' match.
					// To be perfectly accurate, we re-fetch context if it was a manual submission.
					// Clear cached context to force re-fetch with new rank if needed
					this.contextualLeaderboardData = null

					// Show mini leaderboard
					this.fetchAndRenderMiniLeaderboard()
				}
			} else {
				this.scoreSubmitted = false // Allow retry on failure
				console.error("[Score Submit] Submission failed.", {
					status,
					url,
					contentType,
					payload,
					jsonBody: data,
					rawBodySnippet: rawBody ? rawBody.slice(0, 200) : null,
				})
				const errorMessage =
					data && typeof data === "object" && typeof (data as any).message === "string"
						? (data as any).message
						: data && typeof data === "object" && (data as any).error
							? `Failed to submit score: ${(data as any).error}`
							: "Failed to submit score. You can try submitting again."
				this.updateSubmissionUI("error", errorMessage)
			}
		} catch (e) {
			this.scoreSubmitted = false // Allow retry on failure
			console.error("Error submitting score (network or unexpected):", e)
			this.updateSubmissionUI("error", "Network error while submitting score. You can try submitting again.")
		}
	}
	// -----------------------------------------------
	private updatePlayerNameUI() {
		console.log("[updatePlayerNameUI] Function called.")
		const playerName = localStorage.getItem("bp_player_name")

		// Syncing the input and display text. Visibility is handled conditionally during game over.

		if (playerName && playerName.trim() !== "") {
			// Name is set: show display, hide input, pre-fill input
			this.playerNameDisplay?.classList.remove("hidden")
			if (this.displayPlayerNameSpan) {
				this.displayPlayerNameSpan.textContent = playerName
			}
			if (this.playerNameInput) {
				this.playerNameInput.classList.add("hidden") // Hide input when name is set
				this.playerNameInput.value = playerName
			}
			if (this.submitNameBtn) {
				this.submitNameBtn.classList.add("hidden") // Hide submit button when name is set
			}
			if (this.playerNameSubmissionContainer) {
				this.playerNameSubmissionContainer.classList.add("hidden")
			}
		} else {
			// No name: show input, clear input
			this.playerNameDisplay?.classList.add("hidden")
			if (this.playerNameInput) {
				this.playerNameInput.classList.remove("hidden")
				this.playerNameInput.value = ""
			}
			this.playerNameMissingContainer?.classList.remove("hidden")
			// We don't automatically show suggestions here; it's handled in updateUI at game over
		}
	}

	private async fetchAndShowPlayerSuggestions(fetchOnly: boolean = false) {
		console.log(`[fetchAndShowPlayerSuggestions] Triggered. fetchOnly: ${fetchOnly}`)

		// If we already have cached suggestions, use them immediately
		if (!fetchOnly && this.cachedPlayerSuggestions && this.cachedPlayerSuggestions.length > 0) {
			console.log("[fetchAndShowPlayerSuggestions] Using cached suggestions.")
			this.renderPlayerSuggestions(this.cachedPlayerSuggestions)
			return
		}

		if (!this.playerSuggestionsContainer || !this.playerSuggestionsList) {
			console.warn("[fetchAndShowPlayerSuggestions] Containers missing required elements.")
			return
		}

		try {
			const resp = await this.apiFetch("/api/players/identify")
			console.log("[fetchAndShowPlayerSuggestions] Response status:", resp.status)
			if (!resp.ok) return
			const data = await resp.json()

			if (data.ok && data.players && data.players.length > 0) {
				console.log(
					`[fetchAndShowPlayerSuggestions] Identified ${data.players.length} players. Scores:`,
					data.players.map((p: any) => `${p.name}: ${p.best_score}`),
				)
				this.cachedPlayerSuggestions = data.players
				if (!fetchOnly) {
					this.renderPlayerSuggestions(data.players)
				} else {
					console.log("[fetchAndShowPlayerSuggestions] Suggestions cached for later.")
				}
			} else {
				this.cachedPlayerSuggestions = []
				if (!fetchOnly) this.playerSuggestionsContainer.classList.add("hidden")
			}
		} catch (e) {
			console.error("[fetchAndShowPlayerSuggestions] Error:", e)
		}
	}

	private renderPlayerSuggestions(players: Array<{ id: string; name: string; best_score: number; chill_best_score: number }>) {
		if (!this.playerSuggestionsContainer || !this.playerSuggestionsList) return

		this.playerSuggestionsList.innerHTML = ""
		players.forEach((player) => {
			const btn = document.createElement("button")
			btn.className = "suggestion-btn"
			btn.textContent = player.name
			btn.addEventListener("click", () => {
				if (this.playerNameInput) {
					this.playerNameInput.value = player.name
					localStorage.setItem("bp_player_name", player.name)

					// Update cached best scores for this identified player
					this.syncRemoteBestScore({
						best_score: player.best_score,
						chill_best_score: player.chill_best_score,
					})

					// Instead of hiding immediately, show loading in the button
					btn.innerHTML = '<span class="spinner"></span>'
					btn.classList.add("btn-submitting")
					// Disable all buttons in the list to prevent double clicks
					const allBtns = this.playerSuggestionsList?.querySelectorAll("button")
					allBtns?.forEach((b) => ((b as HTMLButtonElement).disabled = true))

					this.updatePlayerNameUI()
					this.syncExistingPlayer()

					// If game over loop is waiting, check PB and submit or show status
					if (this.engine.isGameOver && !this.scoreSubmitted) {
						const contextPromise = this.fetchContextualLeaderboard(this.engine.score)
						this.checkPBAndSubmit(this.engine.score, player.name, contextPromise, true, true).then(() => {
							// After check is done, hide the suggestions
							this.playerNameMissingContainer?.classList.add("hidden")
							this.playerSuggestionsContainer?.classList.add("hidden")
							if (this.playerNameSubmissionContainer) {
								this.playerNameSubmissionContainer.classList.add("hidden")
							}
						})
						console.log(`[renderPlayerSuggestions] Selection of ${player.name} handled via checkPBAndSubmit (silent).`)
					} else {
						// Fallback if not game over (unlikely)
						this.playerNameMissingContainer?.classList.add("hidden")
						this.playerSuggestionsContainer?.classList.add("hidden")
					}
				}
			})
			this.playerSuggestionsList?.appendChild(btn)
		})
		this.playerSuggestionsContainer?.classList.remove("hidden")
	}

	updateUI() {
		document.getElementById("current-score")!.textContent = this.engine.score.toString()
		this.saveHighScore() // Check constantly or delta

		// High Score Notification Check
		// We use priorBestScore to check if we've surpassed the session start high score
		// If priorBestScore is 0, we trigger on the first score > 0
		if (!this.highScoreNotificationShown && this.engine.score > this.priorBestScore && (this.priorBestScore > 0 || this.engine.score > 0)) {
			this.showHighScoreNotification()
			if (this.priorBestScore > 0 && !this.engine.isGameOver) sound.newBest()
			this.highScoreNotificationShown = true
		}

		if (this.engine.isGameOver) {
			// Only run transition logic if overlay was effectively hidden (or we are initializing)
			if (!this.gameOverModal.isVisible()) {
				this.gameOverModal.show()

				// Check if this run was already submitted on a previous session/refresh
				if (!this.scoreSubmitted && this.runId && localStorage.getItem(`bp_submitted_run_${this.runId}`)) {
					this.scoreSubmitted = true
				}

				console.log(`[updateUI] Game Over. scoreSubmitted: ${this.scoreSubmitted}`)

				// Reset submission UI each time the game over screen is first shown
				if (this.scoreSubmitted) {
					this.updateSubmissionUI("success")
				} else {
					this.updateSubmissionUI("idle")
				}
				document.getElementById("final-score")!.textContent = this.engine.score.toString()

				// Start fetching contextual leaderboard in parallel
				this.contextualLeaderboardData = null
				const contextPromise = this.fetchContextualLeaderboard(this.engine.score)

				// Show High Score Label if we beat the prior best
				const highscoreLabel = document.getElementById("game-over-highscore-label")
				if (highscoreLabel) {
					if (this.engine.score > this.priorBestScore) {
						highscoreLabel.classList.remove("hidden")
					} else {
						highscoreLabel.classList.add("hidden")
					}
				}

				// Display a random quote
				const quoteElement = document.getElementById("game-over-quote")
				let quoteLength = 0
				if (quoteElement) {
					const quote = this.getRandomUnusedQuote()
					quoteElement.textContent = quote
					quoteLength = quote.length
				}

				// Initial state: hide everything except header, score, and quote
				const gameOverActions = document.getElementById("game-over-actions")
				const submissionContainer = document.getElementById("player-name-submission-container")
				const miniLeaderboard = document.getElementById("mini-leaderboard-container")
				const statusContainer = document.getElementById("leaderboard-status-container")
				const nameMissingContainer = this.playerNameMissingContainer

				if (gameOverActions) gameOverActions.classList.add("hidden")
				if (submissionContainer) submissionContainer.classList.add("hidden")
				if (miniLeaderboard) miniLeaderboard.classList.add("hidden")
				if (statusContainer) statusContainer.classList.add("hidden")
				if (nameMissingContainer) nameMissingContainer.classList.add("hidden")
				if (this.playerSuggestionsContainer) this.playerSuggestionsContainer.classList.add("hidden")

				if (this.gameOverActionsTimeout) clearTimeout(this.gameOverActionsTimeout)

				// Delay based on reading time: .5s base + 10ms per character
				const delay = Math.min(2000, 500 + quoteLength * 10)

				// Handle leaderboard and submission logic in parallel
				const playerName = localStorage.getItem("bp_player_name")
				const currentScore = this.engine.score

				this.gameOverRevealRequested = false
				// Reveal actions exactly after delay
				this.gameOverActionsTimeout = setTimeout(() => {
					this.gameOverRevealRequested = true
					if (gameOverActions) gameOverActions.classList.remove("hidden")
					this.tryShowNameSubmissionUI()
				}, delay)

				if (currentScore > 0 && !this.scoreSubmitted) {
					this.checkPBAndSubmit(currentScore, playerName, contextPromise)
				}
			}
		}
		if (this.engine.isGameOver) {
			this.updateCountdownUI(null)
		}
	}

	private async checkPBAndSubmit(score: number, playerName: string | null, contextPromise: Promise<any>, isManual: boolean = false, silent: boolean = false) {
		if (this.scoreSubmitted) return

		if (isManual && !silent) {
			this.updateSubmissionUI("submitting")
		}

		const miniStatusText = document.getElementById("mini-leaderboard-status")

		try {
			// Fast check using locally known remote best if available
			const currentRemoteBest = this.chillMode ? this.remoteChillBestScore : this.remoteBestScore
			if (!isManual && currentRemoteBest > 0 && score <= currentRemoteBest) {
				console.log(`[checkPBAndSubmit] Fast-path: Score ${score} <= Remote Best ${currentRemoteBest}. Not a PB.`)
				return
			}

			// Wait for the contextual data (already fetching in parallel)
			const context = await contextPromise
			const isPB = context && context.isPersonalBest

			if (isPB) {
				if (playerName && playerName.trim() !== "") {
					if (miniStatusText) {
						miniStatusText.textContent = isManual ? "New personal best!" : "New personal best! Score was auto-submitted."
					}
					// Autosubmit and show the mini-leaderboard when done
					await this.attemptScoreSubmission()
				} else {
					// PB but no name - try to show input
					this.tryShowNameSubmissionUI()
				}
			} else {
				if (playerName && context && context.personalBest) {
					// We show the message even if silent, because silent just meant "don't show the initial loader"
					this.updateSubmissionUI("idle", `Player Name set to "${playerName}." Score not submitted because it's lower than your personal best (${context.personalBest.score}).`)
					if (this.playerNameSubmissionContainer) this.playerNameSubmissionContainer.classList.add("hidden")
					if (this.playerNameMissingContainer) this.playerNameMissingContainer.classList.add("hidden")
				}
				// Not a personal best - try to show mini-leaderboard
				this.tryShowNameSubmissionUI()
			}
		} catch (e) {
			console.error("Failed to check personal best status:", e)
		}
	}

	private tryShowNameSubmissionUI() {
		const playerName = localStorage.getItem("bp_player_name")
		const currentScore = this.engine.score
		const isPB = this.contextualLeaderboardData?.isPersonalBest

		console.log(`[tryShowNameSubmissionUI] Thinking... revealRequested: ${this.gameOverRevealRequested}, score: ${currentScore}, isPB: ${isPB}, scoreSubmitted: ${this.scoreSubmitted}`)

		// Only show anything if the initial quote delay has passed
		if (!this.gameOverRevealRequested) return

		if (currentScore > 0 && this.scoreSubmitted) {
			this.fetchAndRenderMiniLeaderboard()
		} else if (currentScore > 0 && !this.scoreSubmitted) {
			// We only proceed if we definitely KNOW if it is a PB or not (isPB is boolean, not null/undefined)
			if (isPB === true && (!playerName || playerName.trim() === "")) {
				console.log("[tryShowNameSubmissionUI] Personal Best + No Name. Showing submission UI.")
				if (this.playerNameSubmissionContainer) this.playerNameSubmissionContainer.classList.remove("hidden")
				if (this.playerNameMissingContainer) this.playerNameMissingContainer.classList.remove("hidden")
				this.fetchAndShowPlayerSuggestions()
			} else if (isPB === false) {
				console.log("[tryShowNameSubmissionUI] Not a Personal Best. Skipping leaderboard.")
			}
		}
	}

	private async fetchContextualLeaderboard(score: number): Promise<any> {
		try {
			const playerName = localStorage.getItem("bp_player_name")
			const data = await this.fetchContextualLeaderboardScores(score, playerName)
			this.contextualLeaderboardData = data
			return data
		} catch (e) {
			console.error("Failed to prefetch contextual leaderboard:", e)
			return null
		}
	}

	private async fetchContextualLeaderboardScores(score: number, name: string | null): Promise<any> {
		const mode = this.chillMode ? "chill" : "normal"
		let url = `/api/leaderboard/context?score=${score}&mode=${mode}`
		if (name) {
			url += `&name=${encodeURIComponent(name)}`
		}
		const resp = await this.apiFetch(url)
		if (!resp.ok) throw new Error("Failed to fetch contextual leaderboard")
		return await resp.json()
	}

	private async fetchAndRenderMiniLeaderboard() {
		const miniLeaderboard = document.getElementById("mini-leaderboard-container")
		if (!miniLeaderboard) return

		try {
			const context = this.contextualLeaderboardData || (await this.fetchContextualLeaderboardScores(this.engine.score, null)) // Pass null for name if not available or already cleared
			this.renderMiniLeaderboardFromContext(context)
		} catch (e) {
			console.error("Failed to fetch mini leaderboard:", e)
		}
	}

	private renderMiniLeaderboardFromContext(context: any) {
		const miniLeaderboard = document.getElementById("mini-leaderboard-container")
		const miniList = document.getElementById("mini-leaderboard-list")
		if (!miniLeaderboard || !miniList) return

		miniList.innerHTML = ""
		miniLeaderboard.classList.remove("hidden")

		const playerName = localStorage.getItem("bp_player_name") || "You"
		const playerScore = this.engine.score

		const entries: any[] = []

		// 1. Top Score (always rank 1)
		if (context.topScore) {
			entries.push({ ...context.topScore, isSelf: context.playerRank === 1 })
		}

		// 2. Surrounding + Self
		const playerEntry = { name: playerName, score: playerScore, rank: context.playerRank, isSelf: true }

		// Add neighbors and self, ensuring they are sorted by rank
		const others = [...(context.surrounding || [])]
		if (context.playerRank > 1) {
			others.push(playerEntry)
		}
		others.sort((a, b) => a.rank - b.rank)

		others.forEach((entry) => {
			// Don't duplicate top score if player is rank 1 or neighbors are rank 1
			if (entry.rank > 1) {
				entries.push(entry)
			}
		})

		// Render with ellipses where gaps exist
		entries.forEach((entry, i) => {
			if (i > 0 && entry.rank > entries[i - 1].rank + 1) {
				const liEllipsis = document.createElement("li")
				liEllipsis.className = "leaderboard-ellipsis"
				liEllipsis.style.justifyContent = "center"
				liEllipsis.textContent = "..."
				miniList.appendChild(liEllipsis)
			}

			const li = document.createElement("li")
			if (entry.isSelf) li.classList.add("leaderboard-self")

			const rankSpan = document.createElement("span")
			rankSpan.className = "leaderboard-rank"
			rankSpan.textContent = String(entry.rank)

			const nameSpan = document.createElement("span")
			nameSpan.className = "leaderboard-name"
			nameSpan.textContent = entry.name ?? "???"

			const scoreSpan = document.createElement("span")
			scoreSpan.className = "leaderboard-score"
			scoreSpan.textContent = String(entry.score ?? 0)

			li.appendChild(rankSpan)
			li.appendChild(nameSpan)
			li.appendChild(scoreSpan)
			miniList.appendChild(li)
		})
	}

	private updateCountdownUI(remainingMs: number | null) {
		const barFillBottom = document.querySelector("#hand-timer-bottom .hand-timer-fill") as HTMLDivElement | null

		const applyFill = (fillEl: HTMLDivElement | null, ratio: number, remaining: number | null) => {
			if (!fillEl) return
			if (remaining === null) {
				fillEl.style.width = "0%"
				this.handTimerRatio = null
				return
			}
			const clamped = Math.max(0, Math.min(1, ratio))
			fillEl.style.width = `${clamped * 100}%`
			fillEl.style.background = remaining <= 3000 ? "#ff5f8a" : "linear-gradient(90deg, #7ee0f4, #5ed1c9)"
			this.handTimerRatio = clamped
		}

		if (this.engine.isGameOver) {
			applyFill(barFillBottom, 0, null)
			this.handTimerRatio = null
			return
		}

		if (this.isPaused) {
			// keep current widths; do nothing
			return
		}

		if (remainingMs === null) {
			applyFill(barFillBottom, 0, null)
			this.handTimerRatio = null
			return
		}

		const ratio = remainingMs / this.getHandTimeLimit()
		applyFill(barFillBottom, ratio, remainingMs)
		this.handTimerRatio = Math.max(0, Math.min(1, ratio))
	}

	private syncHandCountdown(now: number) {
		// Don't run countdown logic until a real run has been initialized.
		if (!this.runInitialized || !this.firstBlockPlaced) {
			this.updateCountdownUI(null)
			return
		}

		// Don't start timer during tutorial or if chill mode is active
		if (this.tutorialManager.isActive || this.chillMode) {
			this.updateCountdownUI(null)
			return
		}

		// Detect new hand dealt
		if (this.engine.handGeneration !== this.lastHandGeneration) {
			this.lastHandGeneration = this.engine.handGeneration
			if (!this.engine.isGameOver) {
				this.handDeadline = now + this.getHandTimeLimit()
			} else {
				this.handDeadline = null
			}
		}

		if (this.engine.isGameOver) {
			this.handDeadline = null
			this.timerPanic = false
			this.updateCountdownUI(null)
			return
		}

		// While paused, keep UI showing paused state but do not tick down
		if (this.isPaused) {
			this.updateCountdownUI(this.handDeadline ? this.handDeadline - now : null)
			return
		}

		if (this.handDeadline) {
			const remaining = this.handDeadline - now
			const newPanic = remaining <= 3000 && remaining > 0
			// Fire a single haptic pulse on the transition into panic
			if (newPanic && !this.prevTimerPanic) {
				haptics.timerPanic()
			}
			this.timerPanic = newPanic
			this.prevTimerPanic = newPanic
			// If timer hits zero and there are still blocks in the tray, end the game
			if (remaining <= 0 && this.engine.currentShapes.some((s) => s !== null)) {
				this.endGame()
				this.updateCountdownUI(0)
				return
			}

			this.updateCountdownUI(Math.max(0, remaining))
		} else {
			this.timerPanic = false
			this.prevTimerPanic = false
			this.updateCountdownUI(null)
		}
	}

	private endGame() {
		this.engine.isGameOver = true
		this.handDeadline = null
		this.prevTimerPanic = false
		this.playGameOverCue()
		this.updateUI()
		this.saveGameState()
	}

	private positionTimerBars() {
		const bottomBar = document.getElementById("hand-timer-bottom") as HTMLDivElement | null
		if (!bottomBar || !this.renderer.layout) return

		const { boardRect } = this.renderer.layout
		const containerRect = this.canvas.getBoundingClientRect()
		// Convert layout coords (relative to canvas origin top-left) to absolute within game-container
		const canvasStyleLeft = this.canvas.offsetLeft
		const canvasStyleTop = this.canvas.offsetTop

		const commonWidth = `${boardRect.w}px`

		bottomBar.style.width = commonWidth
		bottomBar.style.left = `${canvasStyleLeft + boardRect.x}px`
		bottomBar.style.top = `${canvasStyleTop + boardRect.y + boardRect.h + 8}px`

		// If layout recalculated and bars would go outside container, clamp
		const containerWidth = containerRect.width
		const clamp = (val: number, min: number, max: number) => Math.min(Math.max(val, min), max)
		const maxLeft = containerWidth - boardRect.w
		const leftBottom = clamp(parseFloat(bottomBar.style.left), 0, maxLeft)
		bottomBar.style.left = `${leftBottom}px`
	}

	private pauseGame() {
		if (this.isPaused || this.engine.isGameOver) return
		this.pauseModal.show()
	}

	private resumeGame() {
		if (!this.isPaused) return
		this.pauseModal.hide()
	}

	private togglePause() {
		if (this.engine.isGameOver) return
		if (this.isPaused) this.resumeGame()
		else this.pauseGame()
	}
	onPointerMove(x: number, y: number) {
		if (this.engine.isGameOver || this.isPaused) {
			this.canvas.style.cursor = ""
			this.hoveredShapeIndex = null
			return
		}

		if (this.dragShape) {
			this.canvas.style.cursor = "none"
			return
		}

		// Tray area detection - Magnetic Snapping
		const { trayRect, boardRect } = this.renderer.layout

		// SNAP CONDITION: Only snap if in the tray area
		const snapThresholdY = boardRect.y + boardRect.h
		if (y < snapThresholdY) {
			this.canvas.style.cursor = ""
			this.hoveredShapeIndex = null
			return
		}

		const shapes = this.engine.currentShapes
		const availableIndices = shapes.map((s, i) => (s !== null ? i : -1)).filter((i) => i !== -1)

		if (availableIndices.length > 0) {
			// Hide native cursor as we are 'snapping' to pieces
			this.canvas.style.cursor = "none"

			let index = this.renderer.traySlotAt(x)

			// If the direct slot is empty, snap to the nearest available one by pixel distance
			if (!shapes[index]) {
				const { shapecenters } = trayRect
				index = availableIndices.reduce((prev, curr) => {
					const distPrev = Math.abs(shapecenters[prev].x - x)
					const distCurr = Math.abs(shapecenters[curr].x - x)
					return distCurr < distPrev ? curr : prev
				})
			}

			this.hoveredShapeIndex = index
			return
		}

		this.canvas.style.cursor = ""
		this.hoveredShapeIndex = null
	}

	onDragStart(index: number) {
		this.dragFeel.reset()
		if (this.engine.isGameOver || this.isPaused) return
		const shape = this.engine.currentShapes[index]
		if (shape) {
			// Check if the shape can be placed anywhere on the grid
			if (!this.engine.canPlaceShape(shape)) {
				// Shape is greyed out (unplaceable), cancel the drag
				this.input.dragState = null
				return
			}
			this.dragShape = shape
			haptics.pickUp()
			sound.pickUp()
			// Input manager handles calling move/end
		} else {
			this.input.dragState = null // Cancel if empty slot
		}
	}

	// Helper to calculate offset from Center to Top-Left Anchor (0,0) cells
	private getShapeCenterOffset(shape: Shape, cellSize: number): { x: number; y: number } {
		const gap = THEME.metrics.cellGap
		let minR = 10,
			maxR = -1,
			minC = 10,
			maxC = -1
		shape.cells.forEach((p) => {
			if (p.r < minR) minR = p.r
			if (p.r > maxR) maxR = p.r
			if (p.c < minC) minC = p.c
			if (p.c > maxC) maxC = p.c
		})

		// Width/Height in pixels
		const width = (maxC - minC + 1) * (cellSize + gap) - gap
		const height = (maxR - minR + 1) * (cellSize + gap) - gap

		// Center relative to the bounding box top-left
		const centerX = width / 2
		const centerY = height / 2

		// Anchor (0,0) position within the bounding box?
		// Shape cells are relative to (0,0).
		// Bounding box starts at (minC, minR) * stride.

		// If we are at Visual Center (vx, vy).
		// The Top-Left of the Bounding Box is at (vx - centerX, vy - centerY).
		// The Anchor (0,0) is relative to the Bounding Box by (-minC, -minR).
		// Wait.
		// Pixel(c, r) = StartX + (c - minC)*stride
		// Pixel(0, 0) = StartX + (0 - minC)*stride
		// StartX = VisualCenter - Width/2

		// So AnchorX = (VisualCenter - Width/2) + (0 - minC) * stride
		// AnchorY = (VisualCenter - Height/2) + (0 - minR) * stride

		const stride = cellSize + gap
		const anchorXRel = -centerX + -minC * stride
		const anchorYRel = -centerY + -minR * stride

		return { x: anchorXRel, y: anchorYRel }
	}

	private getBestPlacement(shape: Shape, anchorX: number, anchorY: number): { r: number; c: number } | null {
		const { boardRect } = this.renderer.layout
		const gap = THEME.metrics.cellGap
		const cellSize = boardRect.cellSize
		const stride = cellSize + gap

		// Floating point grid coordinates
		const cFloat = (anchorX - boardRect.x) / stride
		const rFloat = (anchorY - boardRect.y) / stride
		return bestPlacement((r, c) => this.engine.canPlace(shape, r, c), rFloat, cFloat, this.SNAP_THRESHOLD)
	}

	onDragMove(x: number, y: number) {
		if (!this.dragShape || this.isPaused) return
		this.dragPos = { x, y }

		// Calculate Ghost
		const { boardRect } = this.renderer.layout
		const gap = THEME.metrics.cellGap
		const cellSize = boardRect.cellSize // Actual cell size

		// Adjust x,y (Center) to Anchor Position
		const offset = this.getShapeCenterOffset(this.dragShape, cellSize)
		const anchorX = x + offset.x
		const anchorY = y + offset.y

		const placement = this.getBestPlacement(this.dragShape, anchorX, anchorY)
		this.ghostPos = placement

		// Haptics only on spots the piece can really be dropped on (see ui/dragFeel.ts).
		const pitch = boardRect.cellSize + gap
		let maxR = 0,
			maxC = 0
		this.dragShape.cells.forEach((p) => {
			maxR = Math.max(maxR, p.r)
			maxC = Math.max(maxC, p.c)
		})
		const rowF = (anchorY - boardRect.y) / pitch
		const colF = (anchorX - boardRect.x) / pitch
		for (const h of this.dragFeel.move(placement, x, y, rowF, colF, maxR + 1, maxC + 1, pitch, GRID_SIZE, performance.now())) {
			if (h.kind === "snap") haptics.snap()
			else if (h.kind === "tick") haptics.tick(h.crossedBox)
			else haptics.slam(h.strength)
		}
	}

	/** Drag feel: snap/tick/edge-thud decisions for the current drag. */
	private dragFeel = new DragHaptics()

	onDragEnd(r: number, c: number) {
		if (!this.dragShape || this.isPaused) return

		// The input manager passed r,c based on its own naive calculation (top-left).
		// We really should ignore the passed r,c if it's wrong, or fix it in Input.
		// Actually InputManager thinks x,y is just "currentX".
		// InputManager attempts to calculate r,c in onPointerUp:
		// const c = Math.round((visualX - boardRect.x) / cellSize);
		// visualX there is what we passed to it?
		// No, InputManager uses `currentX + offset`.
		// We need to fix the logic globally or just re-calculate here based on last known pos.

		// Re-calculate based on dragPos (which is accurate visual center)
		if (this.dragPos) {
			const { boardRect } = this.renderer.layout
			const cellSize = boardRect.cellSize

			const offset = this.getShapeCenterOffset(this.dragShape, cellSize)
			const anchorX = this.dragPos.x + offset.x
			const anchorY = this.dragPos.y + offset.y

			const placement = this.getBestPlacement(this.dragShape, anchorX, anchorY)
			if (placement) {
				r = placement.r
				c = placement.c
			} else {
				// Even if no valid placement found by 'snap', we might still want to try the passed r,c
				// or just fail. If getBestPlacement retrieves null, it means no valid placement nearby.
				// So we can probably let the engine check fail or set to -1.
				// Let's rely on the engine check below, but if placement is null here,
				// the engine.canPlace below effectively double-checks.
				// However, we want to ensure we don't accidentally place where we shouldn't.
				// If getBestPlacement returns null, we should probably treat it as invalid.
			}
		}

		// Try to place
		const index = this.engine.currentShapes.indexOf(this.dragShape)

		if (index !== -1 && this.engine.canPlace(this.dragShape, r, c)) {
			const result = this.engine.place(index, r, c, {
				isTutorial: this.tutorialManager.isActive,
			})
			if (result.valid) {
				if (!this.firstBlockPlaced) {
					this.firstBlockPlaced = true
					this.runInitialized = true
				}
				// Spawn animations for cleared cells
				if (result.clearedCells && result.clearedCells.length > 0) {
					result.clearedCells.forEach((pt) => {
						this.renderer.addEffect(new BlockClearEffect(pt.r, pt.c))
					})
				}

				// Haptic + sound feedback, scaled by how many lines/cols/boxes were cleared
				const lineClears = result.clearedRows.length + result.clearedCols.length + result.clearedBoxes.length
				const anyCleared = lineClears > 0 || (result.clearedCells?.length ?? 0) > 0
				const totalCleared = lineClears > 0 ? lineClears : anyCleared ? 1 : 0
				this.updateStreak(anyCleared)
				haptics.place(totalCleared)
				sound.place()
				if (anyCleared) sound.clear(totalCleared, this.streak)
				if (result.gameOver && !this.tutorialManager.isActive) this.playGameOverCue()

				if (result.moveMultiplier && result.moveMultiplier > 1) {
					const { boardRect } = this.renderer.layout
					const x = boardRect.x + boardRect.w / 2
					// Position near the top of the board (15% down) so it's out of the way
					const y = boardRect.y + boardRect.h * 0.15
					this.renderer.addEffect(new FloatingTextEffect(x, y, `Quick! x${result.moveMultiplier}`))
				}

				// Tutorial Hook
				if (this.tutorialManager.isActive) {
					this.tutorialManager.onMove(result)
				}

				this.updateUI()
				this.saveGameState()
			}
		} else if (this.dragPos && this.dragPos.y < this.renderer.layout.trayRect.y) {
			// Dropped over the board where it doesn't fit (dropping back on the tray is just a cancel)
			haptics.invalid()
			sound.invalid()
		}

		// Reset drag state
		this.dragShape = null
		this.dragPos = null
		this.ghostPos = null
	}

	lastTime: number = 0


	/** "Click the board to start" prompt while the locked pointer is waiting to be taken. */
	private updateLockPrompt() {
		const el = document.getElementById("lock-prompt")
		if (!el || !this.lockedPointer) return
		const show =
			this.lockAvailable &&
			this.lockedPointer.waiting &&
			!this.isPaused &&
			!this.engine.isGameOver &&
			!this.tutorialManager?.isActive &&
			!this.settingsModal?.isVisible() &&
			!this.leaderboardModal?.isVisible() &&
			!this.gameOverModal?.isVisible()
		if (show) {
			// Centred on the board: that's where the click goes.
			const { boardRect } = this.renderer.layout
			el.style.left = `${this.canvas.offsetLeft + boardRect.x + boardRect.w / 2}px`
			el.style.top = `${this.canvas.offsetTop + boardRect.y + boardRect.h / 2}px`
		}
		if (show === this.lockPromptShown) return
		this.lockPromptShown = show
		el.classList.toggle("shown", show)
	}

	loop(timestamp: number) {
		if (!this.lastTime) this.lastTime = timestamp
		const dt = (timestamp - this.lastTime) / 1000
		this.lastTime = timestamp
		this.lockedPointer?.sync()
		this.updateLockPrompt()

		// Update animations
		this.renderer.updateEffects(dt)

		const now = Date.now()

		// Advance game state (powerup timers/spawns) only during live play
		if (!this.isPaused) {
			const isGameActive = this.firstBlockPlaced && !this.engine.isGameOver && !this.tutorialManager.isActive
			this.engine.update(now, isGameActive)
		}

		// Manage the per-hand countdown timer
		this.syncHandCountdown(now)
		this.positionTimerBars()

		// Use main engine
		const activeEngine = this.engine

		// Calculate placeability for each shape in tray
		const placeability = activeEngine.currentShapes.map((s) => {
			if (!s) return false
			return activeEngine.canPlaceShape(s)
		})

		this.updateStatusFace(placeability)

		// Show drag state
		const dragShape = this.dragShape
		const dragPos = this.dragPos
		const ghostPos = this.ghostPos

		const handRatio = this.handTimerRatio
		this.renderer.streak = this.streak
		this.renderer.streakGlow = tweak("streak.glow", 1)
		this.renderer.draw(activeEngine, activeEngine, dragShape, dragPos, ghostPos, placeability, this.hoveredShapeIndex, now, handRatio, this.timerPanic, !this.isMobile)

		requestAnimationFrame(this.loop.bind(this))
	}

	private updateStatusFace(placeability: boolean[]) {
		const faceEl = document.getElementById("status-face")
		if (!faceEl) return

		const now = Date.now()

		// 1. Check for Relief Trigger
		// Relief should only happen when we HAD panic (unplaceable pieces) and now we DON'T.
		const hasPanic = placeability.some((p, i) => this.engine.currentShapes[i] && !p)

		// Trigger relief if we were in panic state and now we're not
		if (this.wasInPanicState && !hasPanic) {
			this.reliefUntil = now + 2500 // 2.5s satisfaction
		}

		// Update panic state for next frame
		this.wasInPanicState = hasPanic

		this.lastPlaceability = [...placeability]

		// 2. Determine Face
		let faceClass = "face-normal"

		// Priority 0: Game Over (Dead)
		if (this.engine.isGameOver) {
			faceClass = "face-dead"
		}
		// Priority 1: Relief
		else if (now < this.reliefUntil) {
			faceClass = "face-relief"
		}
		// Priority 2: Timer Panic (last 3s)
		else if (this.timerPanic) {
			faceClass = "face-panic"
		}
		// Priority 3: Panic (Unplaceable Block)
		else if (hasPanic) {
			faceClass = "face-panic"
		}
		// Priority 4: Grid Fullness
		else {
			let filled = 0
			for (let i = 0; i < this.engine.grid.length; i++) {
				if (this.engine.grid[i] !== 0) filled++
			}
			const ratio = filled / this.engine.grid.length

			if (ratio < 0.35) faceClass = "face-normal"
			else if (ratio < 0.65) faceClass = "face-concerned"
			else faceClass = "face-worried"
		}

		// Optimize DOM Write
		if (faceEl.className !== faceClass) {
			faceEl.className = faceClass
		}
	}

	private showHighScoreNotification() {
		const el = document.getElementById("highscore-notification")
		if (!el) return

		// Reset animation by removing and re-adding element or class
		// Force reflow
		el.classList.remove("hidden")
		el.style.animation = "none"
		el.offsetHeight /* trigger reflow */
		el.style.animation = "slideDownFadeOut 3s forwards"

		// Set a timeout to hide it again ensures it doesn't block anything indefinitely,
		// though CSS handles opacity.
		setTimeout(() => {
			el.classList.add("hidden")
		}, 3000)
	}

	/** Game-over sound + haptic, then the new-best fanfare if this run beat the old best. */
	private playGameOverCue() {
		this.onGameEnded()
		haptics.gameOver()
		sound.gameOver()
		if (this.priorBestScore > 0 && this.engine.score > this.priorBestScore) setTimeout(() => sound.newBest(), 900)
		this.showStreakSummary()
	}

	/** Surprise feature: clear streaks. Each clearing placement raises the streak (and the chime's pitch). */
	private updateStreak(cleared: boolean) {
		if (this.tutorialManager.isActive) return
		if (cleared) {
			this.streak++
			this.movesSinceClear = 0
			this.runBestStreak = Math.max(this.runBestStreak, this.streak)
			if (this.streak >= 2) {
				const { boardRect } = this.renderer.layout
				this.renderer.addEffect(new FloatingTextEffect(boardRect.x + boardRect.w / 2, boardRect.y + boardRect.h * 0.42, `Streak ×${this.streak}`, tweak("streak.labelSeconds", 1.1), "#a8f0ff", Math.round(Math.max(18, boardRect.cellSize * 0.55))))
			}
			const bestEver = parseInt(localStorage.getItem("bp_best_streak") || "0", 10)
			if (this.streak > bestEver) localStorage.setItem("bp_best_streak", String(this.streak))
		} else {
			this.movesSinceClear++
			if (this.movesSinceClear >= tweak("streak.graceMoves", 3)) this.streak = 0
		}
		this.updateStreakBadge()
	}

	private resetStreak() {
		this.streak = 0
		this.movesSinceClear = 0
		this.runBestStreak = 0
		this.updateStreakBadge()
	}

	private updateStreakBadge() {
		const el = document.getElementById("streak-badge")
		if (!el) return
		const grace = tweak("streak.graceMoves", 3)
		if (this.streak >= 2) {
			el.classList.remove("hidden")
			el.textContent = `STREAK ${this.streak}`
			el.title = `Clear streak: ${this.streak}. Clear again within ${grace - this.movesSinceClear} placement(s) to keep it.`
			el.dataset.level = String(Math.min(this.streak, 6))
		} else {
			el.classList.add("hidden")
		}
	}

	private showStreakSummary() {
		const el = document.getElementById("game-over-streak")
		if (!el) return
		const bestEver = parseInt(localStorage.getItem("bp_best_streak") || "0", 10)
		if (this.runBestStreak >= 2) {
			el.textContent = this.runBestStreak >= bestEver ? `Longest streak: ${this.runBestStreak} (your best!)` : `Longest streak: ${this.runBestStreak} · best ever ${bestEver}`
			el.classList.remove("hidden")
		} else {
			el.classList.add("hidden")
		}
	}

	async startNewRun() {
		// Clear previous run's submission status from localStorage
		if (this.runId) {
			localStorage.removeItem(`bp_submitted_run_${this.runId}`)
		}

		// Reset submission state and generate new runId/seed for the new run.
		this.scoreSubmitted = false
		this.runId = this.generateRunId()
		this.runToken = null
		void this.ensureRunToken()
		this.gameSeed = this.generateSeed()

		// Start the new run immediately with the generated seed.
		const seed = this.gameSeed
		this.engine.reset(seed)
		this.engine.chillMode = this.chillMode
		if (this.DEBUG_SPAWN_POWERUP_ON_START) {
			this.engine.spawnTestPowerup()
		}

		// The runInitialized state will now be handled by the first block placement
		this.firstBlockPlaced = false
		this.resetStreak()
		this.updateCountdownUI(null)
		this.syncHandCountdown(Date.now())
		this.updateUI() // Explicitly update UI after starting new run
	}
}

// Boot
window.onload = () => {
	if (!PUBLIC) inject()
	if (window.location.pathname === "/simulate") {
		const canvas = document.getElementById("game-canvas") as HTMLCanvasElement
		new Simulator(canvas)
	} else {
		const app = new GameApp()
		if (import.meta.env.VITE_LIMIT_TEST) (window as any).__app = app // play-limit test builds only
		if (SHOTS) {
			document.body.classList.remove("dev-mode")
			document.getElementById("dev-indicator")?.classList.add("hidden")
			document.getElementById("dev-controls-help")?.classList.add("hidden")
			THEME.colors.background = "#050815"
			localStorage.setItem("bp_tutorial_completed", "true")
			;(window as any).__app = app
			;(window as any).__haptics = haptics
			runDemo(app)
		}
	}
}
