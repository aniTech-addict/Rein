export type SlotId = "north" | "south" | "east" | "west" | "center"

export type DiscreteSlotId = Exclude<SlotId, "center">

export type RadialFsmState =
	| "IDLE"
	| "ARC_PRESSED"
	| "PENDING"
	| "JOYSTICK_INNER"
	| "JOYSTICK_EDGE"

export type DiscreteAction<TIcon = unknown> = {
	id: string
	label: string
	icon?: TIcon
	trigger: () => void
}

export type ContinuousAction = {
	id: string
	onClick: () => void
	onMove: (dx: number, dy: number) => void
	onDragRelease: () => void
}

export type RadialSlotMap<TIcon = unknown> = {
	north: DiscreteAction<TIcon> | null
	south: DiscreteAction<TIcon> | null
	east: DiscreteAction<TIcon> | null
	west: DiscreteAction<TIcon> | null
	center: ContinuousAction
}

export interface RadialControllerConfig {
	slopPx: number
	holdDelayMs: number
	repeatIntervalMs: number
	edgeRatio: number
	minSpeedPxPerSec: number
	maxSpeedPxPerSec: number
	maxDtSec: number
	edgeEmitIntervalMs: number
	centerZoneRatio: number
	hapticMs: number
	vibrationFeedback: boolean
	audioFeedback: boolean
}

export const RADIAL_DEFAULTS: RadialControllerConfig = {
	slopPx: 1,
	holdDelayMs: 300,
	repeatIntervalMs: 200,
	edgeRatio: 0.9,
	minSpeedPxPerSec: 120,
	maxSpeedPxPerSec: 400,
	maxDtSec: 0.05,
	edgeEmitIntervalMs: 16,
	centerZoneRatio: 0.5,
	hapticMs: 50,
	vibrationFeedback: true,
	audioFeedback: true,
}

export interface RadialMetrics {
	centerX: number
	centerY: number
	widgetRadius: number
	knobMaxRadius: number
}

export interface RadialPointerInput {
	pointerId: number
	clientX: number
	clientY: number
}

export interface RadialViewState {
	state: RadialFsmState
	activeSlot: SlotId | null
}

export interface ClampedVector {
	x: number
	y: number
	r: number
	ux: number
	uy: number
}

export interface RadialControllerOptions<TIcon = unknown> {
	getSlots: () => RadialSlotMap<TIcon>
	getMetrics: () => RadialMetrics
	onStateChange: (view: RadialViewState) => void
	onKnobTransform: (x: number, y: number, animate: boolean) => void
	config?: Partial<RadialControllerConfig>
	vibrate?: (ms: number) => void
	requestFrame?: (cb: FrameRequestCallback) => number
	cancelFrame?: (id: number) => void
}

export function hitTestPolar(
	dx: number,
	dy: number,
	widgetRadius: number,
	centerZoneRatio: number = RADIAL_DEFAULTS.centerZoneRatio,
): SlotId | null {
	if (widgetRadius <= 0) return null
	const r = Math.hypot(dx, dy) / widgetRadius
	if (r <= centerZoneRatio) return "center"
	if (r > 1) return null

	const theta = Math.atan2(dy, dx)
	if (theta >= -Math.PI * 0.75 && theta < -Math.PI * 0.25) return "north"
	if (theta >= -Math.PI * 0.25 && theta < Math.PI * 0.25) return "east"
	if (theta >= Math.PI * 0.25 && theta < Math.PI * 0.75) return "south"
	return "west"
}

export function clampVector(
	dx: number,
	dy: number,
	rMax: number,
): ClampedVector {
	const rawR = Math.hypot(dx, dy)
	if (rawR === 0 || rMax <= 0) {
		return { x: 0, y: 0, r: 0, ux: 0, uy: 0 }
	}
	const ux = dx / rawR
	const uy = dy / rawR
	const r = Math.min(rawR, rMax)
	return {
		x: ux * r,
		y: uy * r,
		r,
		ux,
		uy,
	}
}

export function computeEdgeVelocity(
	r: number,
	rEdge: number,
	rMax: number,
	minSpeed: number,
	maxSpeed: number,
): number {
	if (r < rEdge || rMax <= rEdge || maxSpeed <= 0) return 0
	const safeMin = Math.min(Math.max(0, minSpeed), maxSpeed)
	const t = Math.min(1, Math.max(0, (r - rEdge) / (rMax - rEdge)))
	return safeMin + t * (maxSpeed - safeMin)
}

function createDefaultFeedback(
	vibrationFeedback: boolean,
	audioFeedback: boolean,
): {
	trigger: (ms: number) => void
	dispose: () => void
} {
	let audioCtx: AudioContext | null = null
	let clickBuffer: AudioBuffer | null = null

	const getClickBuffer = (ctx: AudioContext): AudioBuffer => {
		if (clickBuffer) return clickBuffer
		const durationSec = 0.014
		const length = Math.max(1, Math.floor(ctx.sampleRate * durationSec))
		const buffer = ctx.createBuffer(1, length, ctx.sampleRate)
		const data = buffer.getChannelData(0)
		// Decaying white-noise transient shaped like a crisp mechanical click (no tonal pitch).
		for (let i = 0; i < length; i++) {
			const env = (1 - i / length) ** 3
			data[i] = (Math.random() * 2 - 1) * env
		}
		clickBuffer = buffer
		return buffer
	}

	const playTick = () => {
		if (typeof AudioContext !== "function") return
		try {
			if (!audioCtx) {
				audioCtx = new AudioContext()
			}
			const ctx = audioCtx
			const triggerClick = () => {
				if (ctx !== audioCtx) return
				const now = ctx.currentTime
				const source = ctx.createBufferSource()
				source.buffer = getClickBuffer(ctx)
				const filter = ctx.createBiquadFilter()
				filter.type = "bandpass"
				filter.frequency.setValueAtTime(1200, now)
				filter.Q.setValueAtTime(1.8, now)
				const gain = ctx.createGain()
				gain.gain.setValueAtTime(0.85, now)
				source.connect(filter)
				filter.connect(gain)
				gain.connect(ctx.destination)
				source.start(now)
			}
			if (ctx.state === "suspended") {
				ctx
					.resume()
					.then(triggerClick)
					.catch(() => {})
				return
			}
			triggerClick()
		} catch {
			// Ignore blocked or unsupported Web Audio environments
		}
	}

	return {
		trigger: (ms: number) => {
			if (
				vibrationFeedback &&
				typeof navigator !== "undefined" &&
				typeof navigator.vibrate === "function"
			) {
				try {
					navigator.vibrate(ms)
				} catch {
					// Ignore blocked or unsupported vibration calls
				}
			}
			if (audioFeedback) {
				playTick()
			}
		},
		dispose: () => {
			if (!audioCtx) return
			const ctx = audioCtx
			audioCtx = null
			clickBuffer = null
			ctx.close().catch(() => {})
		},
	}
}

export interface RadialController {
	handlePointerDown: (e: RadialPointerInput) => boolean
	handlePointerMove: (e: RadialPointerInput) => void
	handlePointerUp: (e: RadialPointerInput) => void
	handlePointerCancel: (e: RadialPointerInput) => void
	getState: () => RadialViewState
	destroy: () => void
}

export function createRadialController<TIcon = unknown>(
	options: RadialControllerOptions<TIcon>,
): RadialController {
	const cfg: RadialControllerConfig = {
		...RADIAL_DEFAULTS,
		...options.config,
	}
	const defaultFeedback = options.vibrate
		? null
		: createDefaultFeedback(cfg.vibrationFeedback, cfg.audioFeedback)
	const vibrate = options.vibrate
		? (ms: number) => {
				if (cfg.vibrationFeedback) options.vibrate?.(ms)
			}
		: (defaultFeedback?.trigger ?? (() => {}))
	const requestFrame =
		options.requestFrame ??
		((cb: FrameRequestCallback) => requestAnimationFrame(cb))
	const cancelFrame =
		options.cancelFrame ?? ((id: number) => cancelAnimationFrame(id))

	let state: RadialFsmState = "IDLE"
	let activeSlot: SlotId | null = null
	let activePointerId: number | null = null
	let activeMetrics: RadialMetrics | null = null

	let startX = 0
	let startY = 0
	let lastX = 0
	let lastY = 0
	let prevX = 0
	let prevY = 0

	let pendingTimer: ReturnType<typeof setTimeout> | null = null
	let repeatDelayTimer: ReturnType<typeof setTimeout> | null = null
	let repeatIntervalTimer: ReturnType<typeof setInterval> | null = null

	let rafId: number | null = null
	let lastFrameTime: number | null = null
	let lastEmitTime: number | null = null
	let accX = 0
	let accY = 0
	let edgeVec: ClampedVector = { x: 0, y: 0, r: 0, ux: 0, uy: 0 }

	const emitState = (nextState: RadialFsmState, nextSlot: SlotId | null) => {
		if (state === nextState && activeSlot === nextSlot) return
		state = nextState
		activeSlot = nextSlot
		options.onStateChange({ state, activeSlot })
	}

	const clearTimers = () => {
		if (pendingTimer !== null) {
			clearTimeout(pendingTimer)
			pendingTimer = null
		}
		if (repeatDelayTimer !== null) {
			clearTimeout(repeatDelayTimer)
			repeatDelayTimer = null
		}
		if (repeatIntervalTimer !== null) {
			clearInterval(repeatIntervalTimer)
			repeatIntervalTimer = null
		}
	}

	const stopEdgeLoop = (flush: boolean) => {
		if (rafId !== null) {
			cancelFrame(rafId)
			rafId = null
		}
		if (flush && (accX !== 0 || accY !== 0)) {
			options.getSlots().center.onMove(accX, accY)
		}
		accX = 0
		accY = 0
		lastFrameTime = null
		lastEmitTime = null
	}

	const stepEdge = (timestamp: number) => {
		if (state !== "JOYSTICK_EDGE" || !activeMetrics) {
			rafId = null
			return
		}

		if (lastFrameTime === null || lastEmitTime === null) {
			lastFrameTime = timestamp
			lastEmitTime = timestamp
			rafId = requestFrame(stepEdge)
			return
		}

		const rawDt = (timestamp - lastFrameTime) / 1000
		const dt = Math.min(Math.max(0, rawDt), cfg.maxDtSec)
		lastFrameTime = timestamp

		const rMax = activeMetrics.knobMaxRadius
		const rEdge = rMax * cfg.edgeRatio
		const speed = computeEdgeVelocity(
			edgeVec.r,
			rEdge,
			rMax,
			cfg.minSpeedPxPerSec,
			cfg.maxSpeedPxPerSec,
		)

		accX += edgeVec.ux * speed * dt
		accY += edgeVec.uy * speed * dt

		if (timestamp - lastEmitTime >= cfg.edgeEmitIntervalMs) {
			if (accX !== 0 || accY !== 0) {
				options.getSlots().center.onMove(accX, accY)
			}
			accX = 0
			accY = 0
			lastEmitTime = timestamp
		}

		rafId = requestFrame(stepEdge)
	}

	const startEdgeLoop = () => {
		if (rafId !== null) return
		accX = 0
		accY = 0
		lastFrameTime = null
		lastEmitTime = null
		rafId = requestFrame(stepEdge)
	}

	const enterJoystickInner = (x: number, y: number, metrics: RadialMetrics) => {
		clearTimers()
		prevX = x
		prevY = y
		const clamped = clampVector(
			x - metrics.centerX,
			y - metrics.centerY,
			metrics.knobMaxRadius,
		)
		options.onKnobTransform(clamped.x, clamped.y, false)
		emitState("JOYSTICK_INNER", "center")
	}

	const finishPointer = (pointerId: number, isCancel: boolean) => {
		if (activePointerId === null || pointerId !== activePointerId) return

		const prevState = state
		clearTimers()
		stopEdgeLoop(prevState === "JOYSTICK_EDGE" && !isCancel)

		activePointerId = null
		activeMetrics = null
		emitState("IDLE", null)

		if (prevState === "PENDING") {
			options.onKnobTransform(0, 0, true)
			if (!isCancel) {
				options.getSlots().center.onClick()
			}
			return
		}

		if (prevState === "JOYSTICK_INNER" || prevState === "JOYSTICK_EDGE") {
			options.onKnobTransform(0, 0, true)
			options.getSlots().center.onDragRelease()
		}
	}

	const handlePointerDown = (e: RadialPointerInput): boolean => {
		// Single-pointer only: ignore additional pointers while one is active.
		if (activePointerId !== null) return false

		const metrics = options.getMetrics()
		const slot = hitTestPolar(
			e.clientX - metrics.centerX,
			e.clientY - metrics.centerY,
			metrics.widgetRadius,
			cfg.centerZoneRatio,
		)
		if (!slot) return false

		if (slot === "center") {
			activePointerId = e.pointerId
			activeMetrics = metrics
			startX = e.clientX
			startY = e.clientY
			lastX = e.clientX
			lastY = e.clientY
			// Cancel any in-flight snap-back transition immediately on grab.
			options.onKnobTransform(0, 0, false)
			emitState("PENDING", "center")

			pendingTimer = setTimeout(() => {
				pendingTimer = null
				if (state !== "PENDING" || !activeMetrics) return
				enterJoystickInner(lastX, lastY, activeMetrics)
			}, cfg.holdDelayMs)
			return true
		}

		const action = options.getSlots()[slot]
		if (!action) return false

		activePointerId = e.pointerId
		activeMetrics = metrics
		emitState("ARC_PRESSED", slot)
		vibrate(cfg.hapticMs)
		action.trigger()

		// Keep auto-repeating (with button feedback) while pointer capture holds.
		repeatDelayTimer = setTimeout(() => {
			repeatDelayTimer = null
			if (state !== "ARC_PRESSED" || activeSlot !== slot) return
			vibrate(cfg.hapticMs)
			options.getSlots()[slot]?.trigger()
			repeatIntervalTimer = setInterval(() => {
				if (state !== "ARC_PRESSED" || activeSlot !== slot) {
					clearTimers()
					return
				}
				vibrate(cfg.hapticMs)
				options.getSlots()[slot]?.trigger()
			}, cfg.repeatIntervalMs)
		}, cfg.holdDelayMs)

		return true
	}

	const handlePointerMove = (e: RadialPointerInput) => {
		if (activePointerId === null || e.pointerId !== activePointerId) return
		if (!activeMetrics) return

		lastX = e.clientX
		lastY = e.clientY

		if (state === "ARC_PRESSED") return

		if (state === "PENDING") {
			const dist = Math.hypot(e.clientX - startX, e.clientY - startY)
			if (dist >= cfg.slopPx) {
				// Per spec decision (#2: B), even a fast flick enters JOYSTICK_INNER first,
				// then transitions to JOYSTICK_EDGE on the next move if still in the rim.
				enterJoystickInner(e.clientX, e.clientY, activeMetrics)
			}
			return
		}

		const rMax = activeMetrics.knobMaxRadius
		const rEdge = rMax * cfg.edgeRatio
		const clamped = clampVector(
			e.clientX - activeMetrics.centerX,
			e.clientY - activeMetrics.centerY,
			rMax,
		)
		options.onKnobTransform(clamped.x, clamped.y, false)

		if (state === "JOYSTICK_INNER") {
			if (clamped.r >= rEdge) {
				edgeVec = clamped
				emitState("JOYSTICK_EDGE", "center")
				startEdgeLoop()
				return
			}

			const dx = e.clientX - prevX
			const dy = e.clientY - prevY
			prevX = e.clientX
			prevY = e.clientY
			if (dx !== 0 || dy !== 0) {
				options.getSlots().center.onMove(dx, dy)
			}
			return
		}

		if (state === "JOYSTICK_EDGE") {
			if (clamped.r < rEdge) {
				// Seamlessly return to 1:1 tracking with prev reset so cursor doesn't jump.
				stopEdgeLoop(true)
				prevX = e.clientX
				prevY = e.clientY
				emitState("JOYSTICK_INNER", "center")
				return
			}
			edgeVec = clamped
		}
	}

	const handlePointerUp = (e: RadialPointerInput) => {
		finishPointer(e.pointerId, false)
	}

	const handlePointerCancel = (e: RadialPointerInput) => {
		finishPointer(e.pointerId, true)
	}

	const getState = (): RadialViewState => ({ state, activeSlot })

	const destroy = () => {
		clearTimers()
		stopEdgeLoop(false)
		defaultFeedback?.dispose()
		activePointerId = null
		activeMetrics = null
		state = "IDLE"
		activeSlot = null
	}

	return {
		handlePointerDown,
		handlePointerMove,
		handlePointerUp,
		handlePointerCancel,
		getState,
		destroy,
	}
}
