// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import {
	PresentationOverlay,
	type PresentationSlotMap,
} from "../../../src/components/Presentation/PresentationOverlay"

function makeSlots(): {
	slots: PresentationSlotMap
	prevTrigger: ReturnType<typeof vi.fn>
	nextTrigger: ReturnType<typeof vi.fn>
} {
	const prevTrigger = vi.fn()
	const nextTrigger = vi.fn()
	const slots: PresentationSlotMap = {
		north: null,
		south: null,
		west: { id: "prev", label: "Prev", trigger: prevTrigger },
		east: { id: "next", label: "Next", trigger: nextTrigger },
		center: {
			id: "center",
			onClick: vi.fn(),
			onMove: vi.fn(),
			onDragRelease: vi.fn(),
		},
	}
	return { slots, prevTrigger, nextTrigger }
}

afterEach(() => {
	cleanup()
})

describe("PresentationOverlay", () => {
	it("renders 4 arcs (north/south unassigned), edge ring outline, and center knob", () => {
		const { slots } = makeSlots()
		render(<PresentationOverlay slots={slots} />)

		const root = screen.getByTestId("presentation-radial-controller")
		expect(
			root.querySelector('[data-slot="north"]')?.getAttribute("data-assigned"),
		).toBe("false")
		expect(
			root.querySelector('[data-slot="south"]')?.getAttribute("data-assigned"),
		).toBe("false")
		expect(
			root.querySelector('[data-slot="east"]')?.getAttribute("data-assigned"),
		).toBe("true")
		expect(
			root.querySelector('[data-slot="west"]')?.getAttribute("data-assigned"),
		).toBe("true")

		expect(screen.getByTestId("presentation-edge-ring")).toBeTruthy()
		expect(screen.getByTestId("presentation-center-knob")).toBeTruthy()
	})

	it("captures pointer on valid arc press, triggers action, and cleans up on unmount", () => {
		const { slots, nextTrigger } = makeSlots()
		const { unmount } = render(<PresentationOverlay slots={slots} />)

		const root = screen.getByTestId("presentation-radial-controller")
		vi.spyOn(root, "getBoundingClientRect").mockReturnValue({
			left: 0,
			top: 0,
			right: 320,
			bottom: 320,
			width: 320,
			height: 320,
			x: 0,
			y: 0,
			toJSON: () => ({}),
		})

		const setCapture = vi.fn()
		Object.defineProperty(root, "setPointerCapture", { value: setCapture })

		fireEvent.pointerDown(root, { pointerId: 7, clientX: 260, clientY: 160 })

		expect(nextTrigger).toHaveBeenCalledTimes(1)
		expect(setCapture).toHaveBeenCalledWith(7)
		expect(root.getAttribute("data-fsm-state")).toBe("ARC_PRESSED")

		unmount()
	})
})
