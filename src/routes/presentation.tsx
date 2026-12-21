import { createFileRoute } from "@tanstack/react-router"
import { useEffect, useMemo, useRef, useState } from "react"
import {
	ChevronLeft,
	ChevronRight,
	Keyboard,
	Vibrate,
	Volume2,
	VolumeX,
	WifiOff,
} from "lucide-react"
import {
	PresentationOverlay,
	type PresentationSlotMap,
} from "../components/Presentation/PresentationOverlay"
import { ErrorComponent } from "../components/Trackpad/ErrorComponent"
import { useRemoteConnection } from "../hooks/useRemoteConnection"
import { useWebRtcStream } from "../hooks/useWebRtcStream"
import { useKeepAwake } from "../hooks/useKeepAwake"
import {
	readClientInputConfig,
	sendClientInputConfig,
} from "../utils/clientConfig"
import {
	getLocalStorageItem,
	setLocalStorageItem,
} from "../utils/safeLocalStorage"
import { t } from "../utils/i18n"

export const Route = createFileRoute("/presentation")({
	component: PresentationPage,
})

const hasOnScreenKeyboard = (): boolean => {
	if (typeof window === "undefined") return false
	if ("virtualKeyboard" in navigator) return true
	const isTouchDevice =
		"ontouchstart" in window ||
		navigator.maxTouchPoints > 0 ||
		window.matchMedia("(pointer: coarse)").matches
	if (isTouchDevice) return true
	return /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(
		navigator.userAgent,
	)
}

function PresentationPage() {
	const searchParams = new URLSearchParams(
		typeof window !== "undefined" ? window.location.search : "",
	)

	const urlToken = searchParams.get("token")
	const token = urlToken || getLocalStorageItem("rein_auth_token")

	useEffect(() => {
		if (urlToken) {
			setLocalStorageItem("rein_auth_token", urlToken)
		}
	}, [urlToken])

	const [keepAwake, setKeepAwake] = useState<boolean>(
		() => getLocalStorageItem("rein_keep_awake") !== "false",
	)
	const [vibrationFeedback, setVibrationFeedback] = useState<boolean>(
		() => getLocalStorageItem("rein_presentation_vibration") !== "false",
	)
	const [audioFeedback, setAudioFeedback] = useState<boolean>(
		() => getLocalStorageItem("rein_presentation_audio") !== "false",
	)

	useEffect(() => {
		const onStorage = (e: StorageEvent) => {
			if (e.key === "rein_keep_awake") {
				setKeepAwake(e.newValue !== "false")
			}
			if (e.key === "rein_presentation_vibration") {
				setVibrationFeedback(e.newValue !== "false")
			}
			if (e.key === "rein_presentation_audio") {
				setAudioFeedback(e.newValue !== "false")
			}
		}
		window.addEventListener("storage", onStorage)
		return () => window.removeEventListener("storage", onStorage)
	}, [])

	const toggleVibration = () => {
		setVibrationFeedback((prev) => {
			const next = !prev
			setLocalStorageItem("rein_presentation_vibration", String(next))
			return next
		})
	}

	const toggleAudio = () => {
		setAudioFeedback((prev) => {
			const next = !prev
			setLocalStorageItem("rein_presentation_audio", String(next))
			return next
		})
	}

	const { status, send } = useRemoteConnection()
	useKeepAwake(keepAwake && status === "connected")
	const { error, errorHandle, reconnect, activeSessionId } = useWebRtcStream({
		token,
	})

	const clickReleaseTimerRef = useRef<ReturnType<typeof setTimeout> | null>(
		null,
	)
	const hiddenInputRef = useRef<HTMLInputElement>(null)
	const isComposingRef = useRef(false)
	const lastBlurAtRef = useRef(0)
	const toastTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null)
	const [keyboardOpen, setKeyboardOpen] = useState(false)
	const [noKeyboardToast, setNoKeyboardToast] = useState(false)

	useEffect(() => {
		if (!activeSessionId) return
		sendClientInputConfig(
			token,
			readClientInputConfig(),
			activeSessionId,
		).catch((err) => console.error("Error applying saved input settings:", err))
	}, [activeSessionId, token])

	// Pause per-session RTP forwarding while on the controller-only presentation view.
	useEffect(() => {
		if (status !== "connected") return
		send({ type: "media", paused: true })
		return () => {
			send({ type: "media", paused: false })
		}
	}, [status, send])

	useEffect(() => {
		return () => {
			if (clickReleaseTimerRef.current) {
				clearTimeout(clickReleaseTimerRef.current)
				clickReleaseTimerRef.current = null
			}
			if (toastTimeoutRef.current) {
				clearTimeout(toastTimeoutRef.current)
				toastTimeoutRef.current = null
			}
		}
	}, [])

	const resetHiddenInput = () => {
		if (hiddenInputRef.current) {
			hiddenInputRef.current.value = " "
			hiddenInputRef.current.setSelectionRange(1, 1)
		}
	}

	// Use click handler so iOS Safari reliably opens the native soft keyboard.
	const toggleKeyboard = () => {
		if (!hasOnScreenKeyboard()) {
			setNoKeyboardToast(true)
			if (toastTimeoutRef.current) clearTimeout(toastTimeoutRef.current)
			toastTimeoutRef.current = setTimeout(() => {
				toastTimeoutRef.current = null
				setNoKeyboardToast(false)
			}, 3000)
			return
		}

		const justBlurred = performance.now() - lastBlurAtRef.current < 250
		if (keyboardOpen || justBlurred) {
			lastBlurAtRef.current = 0
			hiddenInputRef.current?.blur()
			setKeyboardOpen(false)
			return
		}

		hiddenInputRef.current?.focus()
		resetHiddenInput()
		setKeyboardOpen(true)
	}

	const handleHiddenInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
		if (isComposingRef.current) return
		const nativeEvent = e.nativeEvent
		const inputType =
			nativeEvent instanceof InputEvent ? nativeEvent.inputType : ""
		const data = nativeEvent instanceof InputEvent ? nativeEvent.data : null
		const val = e.target.value

		if (inputType === "deleteContentBackward" || val.length === 0) {
			send({ type: "key", key: "backspace" })
			resetHiddenInput()
			return
		}

		if (inputType === "insertLineBreak" || inputType === "insertParagraph") {
			send({ type: "key", key: "enter" })
			resetHiddenInput()
			return
		}

		const textToSend = data || (val.length > 1 ? val.slice(1) : null)
		if (textToSend) {
			if (textToSend === " ") {
				send({ type: "key", key: "space" })
			} else {
				send({ type: "text", text: textToSend })
			}
			resetHiddenInput()
		}
	}

	const handleCompositionEnd = (
		e: React.CompositionEvent<HTMLInputElement>,
	) => {
		isComposingRef.current = false
		const val = e.currentTarget.value
		const textToSend = val.startsWith(" ") ? val.slice(1) : val
		if (textToSend) {
			send({ type: "text", text: textToSend })
		}
		resetHiddenInput()
	}

	const handleHiddenKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
		const key = e.key.toLowerCase()
		if (key === "enter") {
			send({ type: "key", key: "enter" })
			resetHiddenInput()
			return
		}
		if (
			key.length > 1 &&
			key !== "unidentified" &&
			key !== "backspace" &&
			key !== "process"
		) {
			send({ type: "key", key })
		}
	}

	const slots = useMemo<PresentationSlotMap>(() => {
		const triggerLeftClick = () => {
			send({ type: "click", button: "left", press: true })
			if (clickReleaseTimerRef.current) {
				clearTimeout(clickReleaseTimerRef.current)
			}
			clickReleaseTimerRef.current = setTimeout(() => {
				clickReleaseTimerRef.current = null
				send({ type: "click", button: "left", press: false })
			}, 50)
		}

		return {
			north: null,
			south: null,
			west: {
				id: "prev-slide",
				label: t("presentation", "prevSlide"),
				icon: <ChevronLeft size={26} aria-hidden="true" />,
				trigger: () => send({ type: "key", key: "arrowleft", pos: "" }),
			},
			east: {
				id: "next-slide",
				label: t("presentation", "nextSlide"),
				icon: <ChevronRight size={26} aria-hidden="true" />,
				trigger: () => send({ type: "key", key: "arrowright", pos: "" }),
			},
			center: {
				id: "center-cursor",
				onClick: triggerLeftClick,
				onMove: (dx, dy) => send({ type: "move", dx, dy }),
				onDragRelease: () => {},
			},
		}
	}, [send])

	if (error) {
		return (
			<ErrorComponent
				error={error}
				errorHandle={errorHandle ?? ""}
				onReconnect={reconnect}
			/>
		)
	}

	const isConnected = status === "connected"

	return (
		<div className="relative flex flex-col items-center justify-center w-full h-full bg-base-300 p-4 gap-4 overflow-hidden">
			<div className="flex items-center gap-2 text-xs text-base-content/60">
				{!isConnected ? (
					<>
						<WifiOff size={14} aria-hidden="true" />
						<span>{t("presentation", "connecting")}</span>
					</>
				) : (
					<span>{t("presentation", "mediaPausedNote")}</span>
				)}
			</div>

			<PresentationOverlay
				slots={slots}
				vibrationFeedback={vibrationFeedback}
				audioFeedback={audioFeedback}
				disabled={!isConnected}
			/>

			<div className="flex items-center gap-2">
				<button
					type="button"
					onClick={toggleVibration}
					aria-pressed={vibrationFeedback}
					className={`btn btn-xs sm:btn-sm gap-1.5 ${
						vibrationFeedback
							? "btn-primary btn-outline"
							: "btn-ghost opacity-60"
					}`}
				>
					<Vibrate size={16} aria-hidden="true" />
					<span>{t("presentation", "vibrationFeedback")}</span>
				</button>

				<button
					type="button"
					onClick={toggleAudio}
					aria-pressed={audioFeedback}
					className={`btn btn-xs sm:btn-sm gap-1.5 ${
						audioFeedback ? "btn-primary btn-outline" : "btn-ghost opacity-60"
					}`}
				>
					{audioFeedback ? (
						<Volume2 size={16} aria-hidden="true" />
					) : (
						<VolumeX size={16} aria-hidden="true" />
					)}
					<span>{t("presentation", "audioFeedback")}</span>
				</button>
			</div>

			<button
				type="button"
				// Prevent stealing focus from the hidden input before click runs so toggling off works reliably.
				onPointerDown={(e) => e.preventDefault()}
				onMouseDown={(e) => e.preventDefault()}
				onClick={toggleKeyboard}
				aria-label={t("presentation", "toggleKeyboard")}
				aria-pressed={keyboardOpen}
				className={`btn btn-circle btn-sm sm:btn-md absolute bottom-4 right-4 z-20 shadow-md ${
					keyboardOpen ? "btn-primary" : "btn-neutral"
				}`}
			>
				<Keyboard size={18} aria-hidden="true" />
			</button>

			{noKeyboardToast && (
				<div className="fixed bottom-16 left-1/2 -translate-x-1/2 z-50 flex items-center gap-2 bg-base-100/95 backdrop-blur-md px-4 py-2.5 rounded-full border border-base-300 shadow-2xl text-xs md:text-sm text-base-content pointer-events-none">
					<Keyboard size={16} className="text-warning shrink-0" />
					<span className="font-medium">
						{t("settings", "noOnscreenKeyboard")}
					</span>
				</div>
			)}

			<input
				ref={hiddenInputRef}
				className="opacity-0 absolute bottom-0 pointer-events-none h-0 w-0"
				defaultValue=" "
				onKeyDown={handleHiddenKeyDown}
				onChange={handleHiddenInputChange}
				onCompositionStart={() => {
					isComposingRef.current = true
				}}
				onCompositionEnd={handleCompositionEnd}
				onBlur={() => {
					lastBlurAtRef.current = performance.now()
					setKeyboardOpen(false)
				}}
				autoComplete="off"
				autoCorrect="off"
				autoCapitalize="off"
				spellCheck={false}
				inputMode="text"
				enterKeyHint="enter"
			/>
		</div>
	)
}
