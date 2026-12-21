"use client"

import type React from "react"
import type { ReactNode } from "react"
import { useEffect, useRef, useState } from "react"
import { Grip } from "lucide-react"
import { t } from "@/utils/i18n"
import {
	RADIAL_DEFAULTS,
	createRadialController,
	type ContinuousAction,
	type DiscreteAction,
	type DiscreteSlotId,
	type RadialController,
	type RadialMetrics,
	type RadialSlotMap,
	type RadialViewState,
} from "./radialController"

export type PresentationDiscreteAction = DiscreteAction<ReactNode>

export type PresentationSlotMap = RadialSlotMap<ReactNode>

export type { ContinuousAction }

export interface PresentationOverlayProps {
	slots: PresentationSlotMap
	minSpeedPxPerSec?: number
	maxSpeedPxPerSec?: number
	vibrationFeedback?: boolean
	audioFeedback?: boolean
	disabled?: boolean
}

const VIEWBOX_SIZE = 320
const CENTER = VIEWBOX_SIZE / 2
const R_OUTER = 152
const R_KNOB_VISUAL = 22
const R_WELL = R_OUTER * RADIAL_DEFAULTS.centerZoneRatio
const R_RING_INNER = R_WELL + 6
const R_KNOB_MAX = Math.max(0, R_WELL - R_KNOB_VISUAL)
const R_EDGE_RING = R_KNOB_MAX * RADIAL_DEFAULTS.edgeRatio
const R_ICON_MID = (R_RING_INNER + R_OUTER) / 2
const ARC_GAP_DEG = 4

interface ArcDefinition {
	id: DiscreteSlotId
	startDeg: number
	endDeg: number
	midDeg: number
}

const ARC_DEFINITIONS: readonly ArcDefinition[] = [
	{
		id: "north",
		startDeg: -135 + ARC_GAP_DEG,
		endDeg: -45 - ARC_GAP_DEG,
		midDeg: -90,
	},
	{
		id: "east",
		startDeg: -45 + ARC_GAP_DEG,
		endDeg: 45 - ARC_GAP_DEG,
		midDeg: 0,
	},
	{
		id: "south",
		startDeg: 45 + ARC_GAP_DEG,
		endDeg: 135 - ARC_GAP_DEG,
		midDeg: 90,
	},
	{
		id: "west",
		startDeg: 135 + ARC_GAP_DEG,
		endDeg: 225 - ARC_GAP_DEG,
		midDeg: 180,
	},
]

function polarToCartesian(r: number, deg: number): { x: number; y: number } {
	const rad = (deg * Math.PI) / 180
	return {
		x: CENTER + r * Math.cos(rad),
		y: CENTER + r * Math.sin(rad),
	}
}

function buildArcPath(
	rInner: number,
	rOuter: number,
	startDeg: number,
	endDeg: number,
): string {
	const outerStart = polarToCartesian(rOuter, startDeg)
	const outerEnd = polarToCartesian(rOuter, endDeg)
	const innerEnd = polarToCartesian(rInner, endDeg)
	const innerStart = polarToCartesian(rInner, startDeg)
	const largeArc = endDeg - startDeg > 180 ? 1 : 0

	return [
		`M ${outerStart.x.toFixed(2)} ${outerStart.y.toFixed(2)}`,
		`A ${rOuter} ${rOuter} 0 ${largeArc} 1 ${outerEnd.x.toFixed(2)} ${outerEnd.y.toFixed(2)}`,
		`L ${innerEnd.x.toFixed(2)} ${innerEnd.y.toFixed(2)}`,
		`A ${rInner} ${rInner} 0 ${largeArc} 0 ${innerStart.x.toFixed(2)} ${innerStart.y.toFixed(2)}`,
		"Z",
	].join(" ")
}

export function PresentationOverlay({
	slots,
	minSpeedPxPerSec = RADIAL_DEFAULTS.minSpeedPxPerSec,
	maxSpeedPxPerSec = RADIAL_DEFAULTS.maxSpeedPxPerSec,
	vibrationFeedback = RADIAL_DEFAULTS.vibrationFeedback,
	audioFeedback = RADIAL_DEFAULTS.audioFeedback,
	disabled = false,
}: PresentationOverlayProps) {
	const containerRef = useRef<HTMLDivElement | null>(null)
	const knobRef = useRef<HTMLDivElement | null>(null)
	const slotsRef = useRef<PresentationSlotMap>(slots)
	const controllerRef = useRef<RadialController | null>(null)
	const [viewState, setViewState] = useState<RadialViewState>({
		state: "IDLE",
		activeSlot: null,
	})

	useEffect(() => {
		slotsRef.current = slots
	}, [slots])

	useEffect(() => {
		const getMetrics = (): RadialMetrics => {
			const el = containerRef.current
			if (!el) {
				return {
					centerX: CENTER,
					centerY: CENTER,
					widgetRadius: R_OUTER,
					knobMaxRadius: R_KNOB_MAX,
				}
			}
			const rect = el.getBoundingClientRect()
			const size = Math.min(rect.width, rect.height)
			const scale = size / VIEWBOX_SIZE
			return {
				centerX: rect.left + rect.width / 2,
				centerY: rect.top + rect.height / 2,
				widgetRadius: R_OUTER * scale,
				knobMaxRadius: R_KNOB_MAX * scale,
			}
		}

		const controller = createRadialController<ReactNode>({
			getSlots: () => slotsRef.current,
			getMetrics,
			onStateChange: setViewState,
			onKnobTransform: (x, y, animate) => {
				const knob = knobRef.current
				if (!knob) return
				knob.style.transition = animate ? "transform 150ms ease-out" : "none"
				knob.style.transform = `translate3d(${x.toFixed(2)}px, ${y.toFixed(2)}px, 0)`
			},
			config: {
				minSpeedPxPerSec,
				maxSpeedPxPerSec,
				vibrationFeedback,
				audioFeedback,
			},
		})

		controllerRef.current = controller
		return () => {
			controller.destroy()
			controllerRef.current = null
		}
	}, [minSpeedPxPerSec, maxSpeedPxPerSec, vibrationFeedback, audioFeedback])

	const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
		if (disabled) return
		const claimed = controllerRef.current?.handlePointerDown({
			pointerId: e.pointerId,
			clientX: e.clientX,
			clientY: e.clientY,
		})
		if (claimed) {
			e.preventDefault()
			try {
				e.currentTarget.setPointerCapture(e.pointerId)
			} catch {
				// Synthetic pointer events in tests may not register an active pointer
			}
		}
	}

	const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
		controllerRef.current?.handlePointerMove({
			pointerId: e.pointerId,
			clientX: e.clientX,
			clientY: e.clientY,
		})
	}

	const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
		controllerRef.current?.handlePointerUp({
			pointerId: e.pointerId,
			clientX: e.clientX,
			clientY: e.clientY,
		})
		if (e.currentTarget.hasPointerCapture?.(e.pointerId)) {
			try {
				e.currentTarget.releasePointerCapture(e.pointerId)
			} catch {
				// Already released by the browser
			}
		}
	}

	const handlePointerCancel = (e: React.PointerEvent<HTMLDivElement>) => {
		controllerRef.current?.handlePointerCancel({
			pointerId: e.pointerId,
			clientX: e.clientX,
			clientY: e.clientY,
		})
		if (e.currentTarget.hasPointerCapture?.(e.pointerId)) {
			try {
				e.currentTarget.releasePointerCapture(e.pointerId)
			} catch {
				// Already released by the browser
			}
		}
	}

	const isJoystickActive =
		viewState.state === "JOYSTICK_INNER" || viewState.state === "JOYSTICK_EDGE"
	const isEdgeActive = viewState.state === "JOYSTICK_EDGE"

	return (
		<div
			ref={containerRef}
			role="application"
			aria-label={t("presentation", "controllerLabel")}
			aria-disabled={disabled}
			data-testid="presentation-radial-controller"
			data-fsm-state={viewState.state}
			className={`relative w-[min(86vw,70dvh,380px)] aspect-square touch-none select-none ${
				disabled ? "opacity-50 pointer-events-none" : "cursor-pointer"
			}`}
			onPointerDown={handlePointerDown}
			onPointerMove={handlePointerMove}
			onPointerUp={handlePointerUp}
			onPointerCancel={handlePointerCancel}
		>
			<svg
				viewBox={`0 0 ${VIEWBOX_SIZE} ${VIEWBOX_SIZE}`}
				className="w-full h-full overflow-visible drop-shadow-sm"
				aria-hidden="true"
			>
				{/* Outer directional arcs */}
				{ARC_DEFINITIONS.map((arc) => {
					const action = slots[arc.id]
					const isAssigned = action !== null
					const isPressed =
						isAssigned &&
						viewState.state === "ARC_PRESSED" &&
						viewState.activeSlot === arc.id

					return (
						<path
							key={arc.id}
							data-slot={arc.id}
							data-assigned={isAssigned}
							data-active={isPressed}
							d={buildArcPath(R_RING_INNER, R_OUTER, arc.startDeg, arc.endDeg)}
							strokeWidth={2}
							className={
								!isAssigned
									? "fill-base-200 stroke-base-content/15 opacity-70"
									: isPressed
										? "fill-primary/25 stroke-primary transition-colors duration-75"
										: "fill-base-100 stroke-base-content/25 transition-colors duration-100"
							}
						/>
					)
				})}

				{/* Center knob well */}
				<circle
					cx={CENTER}
					cy={CENTER}
					r={R_WELL}
					strokeWidth={1.75}
					className="fill-base-100 stroke-base-content/30"
				/>

				{/* Subtle outline marking the continuous edge-motion threshold (r_edge) */}
				<circle
					data-testid="presentation-edge-ring"
					cx={CENTER}
					cy={CENTER}
					r={R_EDGE_RING}
					fill="none"
					strokeWidth={1.5}
					strokeDasharray="4 4"
					className={
						isEdgeActive
							? "stroke-primary/80 transition-colors duration-100"
							: "stroke-base-content/35 transition-colors duration-150"
					}
				/>
			</svg>

			{/* HTML overlay for crisp icons & labels at each arc's polar midpoint */}
			<div className="pointer-events-none absolute inset-0">
				{ARC_DEFINITIONS.map((arc) => {
					const action = slots[arc.id]
					const pos = polarToCartesian(R_ICON_MID, arc.midDeg)
					const leftPct = (pos.x / VIEWBOX_SIZE) * 100
					const topPct = (pos.y / VIEWBOX_SIZE) * 100
					const isPressed =
						action !== null &&
						viewState.state === "ARC_PRESSED" &&
						viewState.activeSlot === arc.id

					return (
						<div
							key={arc.id}
							style={{ left: `${leftPct}%`, top: `${topPct}%` }}
							className={`absolute -translate-x-1/2 -translate-y-1/2 flex flex-col items-center justify-center gap-0.5 ${
								!action
									? "text-base-content/20"
									: isPressed
										? "text-primary scale-95 transition-transform duration-75"
										: "text-base-content transition-transform duration-100"
							}`}
						>
							{action ? (
								<>
									{action.icon}
									<span className="text-[10px] font-medium leading-none uppercase tracking-wide opacity-75">
										{action.label}
									</span>
								</>
							) : (
								<span
									role="img"
									className="w-2 h-2 rounded-full bg-base-content/15"
									aria-label={t("presentation", "unassignedSlot")}
								/>
							)}
						</div>
					)
				})}
			</div>

			{/* Center knob moved directly via translate3d() without React re-renders */}
			<div className="pointer-events-none absolute inset-0 flex items-center justify-center">
				<div
					ref={knobRef}
					role="img"
					data-testid="presentation-center-knob"
					aria-label={t("presentation", "centerKnob")}
					style={{ transform: "translate3d(0px, 0px, 0)" }}
					className={`w-[13.5%] h-[13.5%] min-w-10 min-h-10 rounded-full border-2 shadow-lg flex items-center justify-center will-change-transform ${
						isEdgeActive
							? "bg-primary border-primary text-primary-content shadow-xl"
							: isJoystickActive
								? "bg-base-200 border-primary text-primary"
								: viewState.state === "PENDING"
									? "bg-base-200 border-primary/70 text-base-content"
									: "bg-base-200 border-base-content/40 text-base-content"
					}`}
				>
					<Grip size={18} aria-hidden="true" />
				</div>
			</div>
		</div>
	)
}
