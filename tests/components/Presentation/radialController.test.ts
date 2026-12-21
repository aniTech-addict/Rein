import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
	RADIAL_DEFAULTS,
	clampVector,
	computeEdgeVelocity,
	createRadialController,
	hitTestPolar,
	type RadialMetrics,
	type RadialSlotMap,
	type RadialViewState,
} from "../../../src/components/Presentation/radialController"

const METRICS: RadialMetrics = {
	centerX: 160,
	centerY: 160,
	widgetRadius: 150,
	knobMaxRadius: 40,
}
const {
	slopPx,
	holdDelayMs,
	repeatIntervalMs,
	edgeRatio,
	minSpeedPxPerSec,
	maxSpeedPxPerSec,
	maxDtSec,
	edgeEmitIntervalMs,
	centerZoneRatio,
	hapticMs,
} = RADIAL_DEFAULTS
const R_EDGE = METRICS.knobMaxRadius * edgeRatio
const INNER_STEP_X = METRICS.centerX + Math.min(slopPx + 1, R_EDGE * 0.5)
const SUB_SLOP_X = METRICS.centerX + slopPx * 0.5
const AT_SLOP_X = METRICS.centerX + slopPx
const FULL_RIM_X = METRICS.centerX + METRICS.knobMaxRadius
const INSIDE_EDGE_X = METRICS.centerX + R_EDGE * 0.5
const ARC_MID_OFFSET = METRICS.widgetRadius * ((centerZoneRatio + 1) / 2)

function createHarness(overrides?: {
	north?: RadialSlotMap["north"]
	south?: RadialSlotMap["south"]
	east?: RadialSlotMap["east"]
	west?: RadialSlotMap["west"]
}) {
	const westTrigger = vi.fn()
	const eastTrigger = vi.fn()
	const onClick = vi.fn()
	const onMove = vi.fn()
	const onDragRelease = vi.fn()
	const onStateChange = vi.fn<(view: RadialViewState) => void>()
	const onKnobTransform =
		vi.fn<(x: number, y: number, animate: boolean) => void>()
	const vibrate = vi.fn<(ms: number) => void>()

	let nextFrameId = 1
	const frames = new Map<number, FrameRequestCallback>()
	const requestFrame = vi.fn((cb: FrameRequestCallback) => {
		const id = nextFrameId++
		frames.set(id, cb)
		return id
	})
	const cancelFrame = vi.fn((id: number) => {
		frames.delete(id)
	})

	const flushFrame = (timestamp: number) => {
		const entries = [...frames.entries()]
		frames.clear()
		for (const [, cb] of entries) {
			cb(timestamp)
		}
	}

	const slots: RadialSlotMap = {
		north: overrides?.north ?? null,
		south: overrides?.south ?? null,
		west:
			overrides?.west !== undefined
				? overrides.west
				: { id: "prev", label: "Prev", trigger: westTrigger },
		east:
			overrides?.east !== undefined
				? overrides.east
				: { id: "next", label: "Next", trigger: eastTrigger },
		center: {
			id: "center",
			onClick,
			onMove,
			onDragRelease,
		},
	}

	const controller = createRadialController({
		getSlots: () => slots,
		getMetrics: () => METRICS,
		onStateChange,
		onKnobTransform,
		vibrate,
		requestFrame,
		cancelFrame,
	})

	return {
		controller,
		westTrigger,
		eastTrigger,
		onClick,
		onMove,
		onDragRelease,
		onStateChange,
		onKnobTransform,
		vibrate,
		requestFrame,
		cancelFrame,
		flushFrame,
		pendingFrameCount: () => frames.size,
	}
}

describe("polar hit-testing and vector math", () => {
	it("maps polar coordinates to center, 4 arcs, and null outside", () => {
		const insideCenter = METRICS.widgetRadius * (centerZoneRatio * 0.85)
		expect(hitTestPolar(0, 0, METRICS.widgetRadius)).toBe("center")
		expect(hitTestPolar(insideCenter, 0, METRICS.widgetRadius)).toBe("center")
		expect(hitTestPolar(0, -ARC_MID_OFFSET, METRICS.widgetRadius)).toBe("north")
		expect(hitTestPolar(ARC_MID_OFFSET, 0, METRICS.widgetRadius)).toBe("east")
		expect(hitTestPolar(0, ARC_MID_OFFSET, METRICS.widgetRadius)).toBe("south")
		expect(hitTestPolar(-ARC_MID_OFFSET, 0, METRICS.widgetRadius)).toBe("west")
		expect(
			hitTestPolar(METRICS.widgetRadius + 10, 0, METRICS.widgetRadius),
		).toBeNull()
		expect(hitTestPolar(10, 10, 0)).toBeNull()
	})

	it("clamps vectors to rMax and handles zero vectors", () => {
		expect(clampVector(0, 0, 40)).toEqual({ x: 0, y: 0, r: 0, ux: 0, uy: 0 })

		const inside = clampVector(10, 0, 40)
		expect(inside.r).toBeCloseTo(10)
		expect(inside.x).toBeCloseTo(10)
		expect(inside.ux).toBeCloseTo(1)

		const outside = clampVector(100, 0, 40)
		expect(outside.r).toBeCloseTo(40)
		expect(outside.x).toBeCloseTo(40)
		expect(outside.y).toBeCloseTo(0)
	})

	it("ramps edge velocity from minSpeedPxPerSec at rEdge to maxSpeedPxPerSec at rMax", () => {
		const rMax = METRICS.knobMaxRadius
		const midpoint = (R_EDGE + rMax) / 2
		expect(
			computeEdgeVelocity(
				R_EDGE - 1,
				R_EDGE,
				rMax,
				minSpeedPxPerSec,
				maxSpeedPxPerSec,
			),
		).toBe(0)
		expect(
			computeEdgeVelocity(
				R_EDGE,
				R_EDGE,
				rMax,
				minSpeedPxPerSec,
				maxSpeedPxPerSec,
			),
		).toBeCloseTo(minSpeedPxPerSec)
		expect(
			computeEdgeVelocity(
				midpoint,
				R_EDGE,
				rMax,
				minSpeedPxPerSec,
				maxSpeedPxPerSec,
			),
		).toBeCloseTo((minSpeedPxPerSec + maxSpeedPxPerSec) / 2)
		expect(
			computeEdgeVelocity(
				rMax,
				R_EDGE,
				rMax,
				minSpeedPxPerSec,
				maxSpeedPxPerSec,
			),
		).toBeCloseTo(maxSpeedPxPerSec)
		expect(
			computeEdgeVelocity(
				rMax + 20,
				R_EDGE,
				rMax,
				minSpeedPxPerSec,
				maxSpeedPxPerSec,
			),
		).toBeCloseTo(maxSpeedPxPerSec)
		expect(
			computeEdgeVelocity(
				R_EDGE,
				R_EDGE,
				rMax,
				maxSpeedPxPerSec + 100,
				maxSpeedPxPerSec,
			),
		).toBeCloseTo(maxSpeedPxPerSec)
	})
})

describe("createRadialController FSM", () => {
	beforeEach(() => {
		vi.useFakeTimers()
	})

	afterEach(() => {
		vi.useRealTimers()
	})

	it("ignores unassigned north/south arcs", () => {
		const h = createHarness()
		expect(
			h.controller.handlePointerDown({
				pointerId: 1,
				clientX: METRICS.centerX,
				clientY: METRICS.centerY - ARC_MID_OFFSET,
			}),
		).toBe(false)
		expect(
			h.controller.handlePointerDown({
				pointerId: 2,
				clientX: METRICS.centerX,
				clientY: METRICS.centerY + ARC_MID_OFFSET,
			}),
		).toBe(false)
		expect(h.controller.getState()).toEqual({ state: "IDLE", activeSlot: null })
		expect(h.vibrate).not.toHaveBeenCalled()
	})

	it("fires discrete arc immediately, vibrates, and repeats at configured interval after hold delay even if pointer drifts", () => {
		const h = createHarness()
		const claimed = h.controller.handlePointerDown({
			pointerId: 1,
			clientX: METRICS.centerX + ARC_MID_OFFSET,
			clientY: METRICS.centerY,
		})
		expect(claimed).toBe(true)
		expect(h.controller.getState()).toEqual({
			state: "ARC_PRESSED",
			activeSlot: "east",
		})
		expect(h.vibrate).toHaveBeenCalledWith(hapticMs)
		expect(h.eastTrigger).toHaveBeenCalledTimes(1)

		// Pointer drifts outside the east arc while still captured -> keeps repeating
		h.controller.handlePointerMove({
			pointerId: 1,
			clientX: 40,
			clientY: 40,
		})

		vi.advanceTimersByTime(holdDelayMs - 1)
		expect(h.eastTrigger).toHaveBeenCalledTimes(1)

		vi.advanceTimersByTime(1)
		expect(h.eastTrigger).toHaveBeenCalledTimes(2)

		vi.advanceTimersByTime(repeatIntervalMs)
		expect(h.eastTrigger).toHaveBeenCalledTimes(3)

		vi.advanceTimersByTime(repeatIntervalMs)
		expect(h.eastTrigger).toHaveBeenCalledTimes(4)
		expect(h.vibrate).toHaveBeenCalledTimes(4)

		h.controller.handlePointerUp({ pointerId: 1, clientX: 40, clientY: 40 })
		expect(h.controller.getState()).toEqual({ state: "IDLE", activeSlot: null })

		vi.advanceTimersByTime(repeatIntervalMs * 3 + 100)
		expect(h.eastTrigger).toHaveBeenCalledTimes(4)
		expect(h.onDragRelease).not.toHaveBeenCalled()
	})

	it("enforces single-pointer lock", () => {
		const h = createHarness()
		h.controller.handlePointerDown({
			pointerId: 1,
			clientX: METRICS.centerX,
			clientY: METRICS.centerY,
		})
		const secondClaimed = h.controller.handlePointerDown({
			pointerId: 2,
			clientX: METRICS.centerX + ARC_MID_OFFSET,
			clientY: METRICS.centerY,
		})
		expect(secondClaimed).toBe(false)
		expect(h.eastTrigger).not.toHaveBeenCalled()
		h.controller.handlePointerUp({
			pointerId: 2,
			clientX: METRICS.centerX + ARC_MID_OFFSET,
			clientY: METRICS.centerY,
		})
		expect(h.controller.getState().state).toBe("PENDING")
	})

	it("triggers onClick on quick center tap (< slopPx, < holdDelayMs) without calling onDragRelease", () => {
		const h = createHarness()
		h.controller.handlePointerDown({
			pointerId: 1,
			clientX: METRICS.centerX,
			clientY: METRICS.centerY,
		})
		h.controller.handlePointerMove({
			pointerId: 1,
			clientX: SUB_SLOP_X,
			clientY: METRICS.centerY,
		})
		vi.advanceTimersByTime(Math.max(0, holdDelayMs - 10))
		h.controller.handlePointerUp({
			pointerId: 1,
			clientX: SUB_SLOP_X,
			clientY: METRICS.centerY,
		})

		expect(h.onClick).toHaveBeenCalledTimes(1)
		expect(h.onDragRelease).not.toHaveBeenCalled()
		expect(h.vibrate).not.toHaveBeenCalled()
		expect(h.controller.getState()).toEqual({ state: "IDLE", activeSlot: null })
	})

	it("does not trigger onClick when center PENDING is cancelled", () => {
		const h = createHarness()
		h.controller.handlePointerDown({
			pointerId: 1,
			clientX: METRICS.centerX,
			clientY: METRICS.centerY,
		})
		h.controller.handlePointerCancel({
			pointerId: 1,
			clientX: METRICS.centerX,
			clientY: METRICS.centerY,
		})
		expect(h.onClick).not.toHaveBeenCalled()
		expect(h.onDragRelease).not.toHaveBeenCalled()
		expect(h.controller.getState()).toEqual({ state: "IDLE", activeSlot: null })
	})

	it("enters JOYSTICK_INNER at slopPx and emits 1:1 deltas, calling onDragRelease on lift", () => {
		const h = createHarness()
		h.controller.handlePointerDown({
			pointerId: 1,
			clientX: METRICS.centerX,
			clientY: METRICS.centerY,
		})
		// Cancel snap-back transition immediately on grab
		expect(h.onKnobTransform).toHaveBeenCalledWith(0, 0, false)

		h.controller.handlePointerMove({
			pointerId: 1,
			clientX: AT_SLOP_X,
			clientY: METRICS.centerY,
		})
		expect(h.controller.getState().state).toBe("JOYSTICK_INNER")
		expect(h.vibrate).not.toHaveBeenCalled()
		expect(h.onMove).not.toHaveBeenCalled()

		const nextX = AT_SLOP_X + 5
		const nextY = METRICS.centerY + 3
		h.controller.handlePointerMove({
			pointerId: 1,
			clientX: nextX,
			clientY: nextY,
		})
		expect(h.onMove).toHaveBeenCalledWith(5, 3)

		// Stationary move emits nothing
		h.controller.handlePointerMove({
			pointerId: 1,
			clientX: nextX,
			clientY: nextY,
		})
		expect(h.onMove).toHaveBeenCalledTimes(1)

		h.controller.handlePointerUp({
			pointerId: 1,
			clientX: nextX,
			clientY: nextY,
		})
		expect(h.onClick).not.toHaveBeenCalled()
		expect(h.onDragRelease).toHaveBeenCalledTimes(1)
		expect(h.onKnobTransform).toHaveBeenLastCalledWith(0, 0, true)
	})

	it("enters JOYSTICK_INNER after holdDelayMs even without moving slopPx", () => {
		const h = createHarness()
		h.controller.handlePointerDown({
			pointerId: 1,
			clientX: METRICS.centerX,
			clientY: METRICS.centerY,
		})
		vi.advanceTimersByTime(holdDelayMs)
		expect(h.controller.getState().state).toBe("JOYSTICK_INNER")
		expect(h.vibrate).not.toHaveBeenCalled()
	})

	it("enters JOYSTICK_INNER first on fast flick past r_edge, then JOYSTICK_EDGE on next move", () => {
		const h = createHarness()
		h.controller.handlePointerDown({
			pointerId: 1,
			clientX: METRICS.centerX,
			clientY: METRICS.centerY,
		})
		// Fast flick straight to full rim (rMax > rEdge)
		h.controller.handlePointerMove({
			pointerId: 1,
			clientX: FULL_RIM_X,
			clientY: METRICS.centerY,
		})
		expect(h.controller.getState().state).toBe("JOYSTICK_INNER")
		expect(h.pendingFrameCount()).toBe(0)

		// Next move enters JOYSTICK_EDGE and starts rAF loop without emitting 1:1 delta
		h.controller.handlePointerMove({
			pointerId: 1,
			clientX: FULL_RIM_X + 2,
			clientY: METRICS.centerY,
		})
		expect(h.controller.getState().state).toBe("JOYSTICK_EDGE")
		expect(h.onMove).not.toHaveBeenCalled()
		expect(h.pendingFrameCount()).toBe(1)
	})

	it("accumulates edge-motion deltas across sub-cadence frames and clamps dt <= maxDtSec", () => {
		const h = createHarness()
		h.controller.handlePointerDown({
			pointerId: 1,
			clientX: METRICS.centerX,
			clientY: METRICS.centerY,
		})
		h.controller.handlePointerMove({
			pointerId: 1,
			clientX: INNER_STEP_X,
			clientY: METRICS.centerY,
		})
		// Move to full rim (speed = maxSpeedPxPerSec)
		h.controller.handlePointerMove({
			pointerId: 1,
			clientX: FULL_RIM_X,
			clientY: METRICS.centerY,
		})
		expect(h.controller.getState().state).toBe("JOYSTICK_EDGE")

		const halfInterval = edgeEmitIntervalMs / 2

		// First frame establishes baseline
		h.flushFrame(1000)
		expect(h.onMove).not.toHaveBeenCalled()

		// Half-cadence later (< edgeEmitIntervalMs) -> accumulated, not emitted yet
		h.flushFrame(1000 + halfInterval)
		expect(h.onMove).not.toHaveBeenCalled()

		// Full cadence reached -> emits accumulated delta
		h.flushFrame(1000 + edgeEmitIntervalMs)
		expect(h.onMove).toHaveBeenCalledTimes(1)
		const [dx1, dy1] = h.onMove.mock.calls[0]
		expect(dx1).toBeCloseTo(maxSpeedPxPerSec * (edgeEmitIntervalMs / 1000), 4)
		expect(dy1).toBeCloseTo(0, 4)

		// Long stall -> clamped to maxDtSec
		const stallMs = maxDtSec * 1000 * 10
		h.flushFrame(1000 + edgeEmitIntervalMs + stallMs)
		expect(h.onMove).toHaveBeenCalledTimes(2)
		const [dx2] = h.onMove.mock.calls[1]
		expect(dx2).toBeCloseTo(maxSpeedPxPerSec * maxDtSec, 4)

		h.controller.handlePointerUp({
			pointerId: 1,
			clientX: FULL_RIM_X,
			clientY: METRICS.centerY,
		})
		expect(h.pendingFrameCount()).toBe(0)
		expect(h.onDragRelease).toHaveBeenCalledTimes(1)
	})

	it("returns seamlessly from JOYSTICK_EDGE to JOYSTICK_INNER with prev reset", () => {
		const h = createHarness()
		h.controller.handlePointerDown({
			pointerId: 1,
			clientX: METRICS.centerX,
			clientY: METRICS.centerY,
		})
		h.controller.handlePointerMove({
			pointerId: 1,
			clientX: INNER_STEP_X,
			clientY: METRICS.centerY,
		})
		h.controller.handlePointerMove({
			pointerId: 1,
			clientX: FULL_RIM_X,
			clientY: METRICS.centerY,
		})
		expect(h.controller.getState().state).toBe("JOYSTICK_EDGE")

		// Pull back inside rEdge -> returns to JOYSTICK_INNER without emitting jump
		h.controller.handlePointerMove({
			pointerId: 1,
			clientX: INSIDE_EDGE_X,
			clientY: METRICS.centerY,
		})
		expect(h.controller.getState().state).toBe("JOYSTICK_INNER")
		expect(h.pendingFrameCount()).toBe(0)
		expect(h.onMove).not.toHaveBeenCalled()

		// Next small inner move emits exact delta from reset prev (+3)
		h.controller.handlePointerMove({
			pointerId: 1,
			clientX: INSIDE_EDGE_X + 3,
			clientY: METRICS.centerY,
		})
		expect(h.onMove).toHaveBeenCalledWith(3, 0)
	})

	it("cleans up timers and rAF on destroy()", () => {
		const h = createHarness()
		h.controller.handlePointerDown({
			pointerId: 1,
			clientX: METRICS.centerX + ARC_MID_OFFSET,
			clientY: METRICS.centerY,
		})
		h.controller.destroy()
		vi.advanceTimersByTime(holdDelayMs + repeatIntervalMs * 3)
		expect(h.eastTrigger).toHaveBeenCalledTimes(1)
		expect(h.controller.getState()).toEqual({ state: "IDLE", activeSlot: null })
	})

	it("triggers vibrationFeedback and audioFeedback independently according to config flags", async () => {
		const sourceStart = vi.fn()
		const closeMock = vi.fn(() => Promise.resolve())
		const resumeMock = vi.fn(() => Promise.resolve())

		class FakeAudioContext {
			state = "suspended"
			currentTime = 0
			sampleRate = 48000
			destination = {}
			resume = resumeMock
			close = closeMock
			createBuffer(_channels: number, length: number) {
				const data = new Float32Array(length)
				return { getChannelData: () => data }
			}
			createBufferSource() {
				return {
					buffer: null,
					connect: vi.fn(),
					start: sourceStart,
				}
			}
			createBiquadFilter() {
				return {
					type: "bandpass",
					frequency: { setValueAtTime: vi.fn() },
					Q: { setValueAtTime: vi.fn() },
					connect: vi.fn(),
				}
			}
			createGain() {
				return {
					gain: { setValueAtTime: vi.fn() },
					connect: vi.fn(),
				}
			}
		}

		// Returns true to prove audio still fires alongside vibration when both flags are true
		const vibrateSpy = vi.fn(() => true)
		vi.stubGlobal("navigator", { vibrate: vibrateSpy })
		vi.stubGlobal("AudioContext", FakeAudioContext)

		const makeController = (config: {
			vibrationFeedback: boolean
			audioFeedback: boolean
		}) =>
			createRadialController({
				getSlots: () => ({
					north: null,
					south: null,
					west: null,
					east: { id: "next", label: "Next", trigger: vi.fn() },
					center: {
						id: "center",
						onClick: vi.fn(),
						onMove: vi.fn(),
						onDragRelease: vi.fn(),
					},
				}),
				getMetrics: () => METRICS,
				onStateChange: vi.fn(),
				onKnobTransform: vi.fn(),
				config,
			})

		try {
			// Both true -> both fire
			const both = makeController({
				vibrationFeedback: true,
				audioFeedback: true,
			})
			both.handlePointerDown({
				pointerId: 1,
				clientX: METRICS.centerX + ARC_MID_OFFSET,
				clientY: METRICS.centerY,
			})
			await Promise.resolve()
			expect(vibrateSpy).toHaveBeenCalledTimes(1)
			expect(vibrateSpy).toHaveBeenCalledWith(hapticMs)
			expect(resumeMock).toHaveBeenCalledTimes(1)
			expect(sourceStart).toHaveBeenCalledTimes(1)
			both.destroy()
			expect(closeMock).toHaveBeenCalledTimes(1)

			// Audio only
			vibrateSpy.mockClear()
			sourceStart.mockClear()
			const audioOnly = makeController({
				vibrationFeedback: false,
				audioFeedback: true,
			})
			audioOnly.handlePointerDown({
				pointerId: 2,
				clientX: METRICS.centerX + ARC_MID_OFFSET,
				clientY: METRICS.centerY,
			})
			await Promise.resolve()
			expect(vibrateSpy).not.toHaveBeenCalled()
			expect(sourceStart).toHaveBeenCalledTimes(1)
			audioOnly.destroy()

			// Vibration only
			vibrateSpy.mockClear()
			sourceStart.mockClear()
			const vibOnly = makeController({
				vibrationFeedback: true,
				audioFeedback: false,
			})
			vibOnly.handlePointerDown({
				pointerId: 3,
				clientX: METRICS.centerX + ARC_MID_OFFSET,
				clientY: METRICS.centerY,
			})
			await Promise.resolve()
			expect(vibrateSpy).toHaveBeenCalledTimes(1)
			expect(sourceStart).not.toHaveBeenCalled()
			vibOnly.destroy()
		} finally {
			vi.unstubAllGlobals()
		}
	})
})
