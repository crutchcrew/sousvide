// oxlint-disable eslint/max-lines

import { invariant } from '@crutchcrew/invariant'
import { formatExact } from '@sousvide/ui/format'
import { reactive } from '@sousvide/ui/reactive'
import { getContext, setContext } from 'svelte'

import type { PlayerBackend } from '../backend'
import { currentChapterIndex } from '../chapters'
import { isWirelessTarget } from '../engine/airplay'
import {
	captionSelector,
	DEFAULT_CAPTION_ANCHOR,
	DEFAULT_CAPTION_STYLE,
	linesAt,
	pictureBox,
	trackLabel,
	type Box,
	type CaptionAnchor,
	type CaptionStyle,
} from '../engine/captions'
import type { DiagnosticsListener } from '../engine/diagnostics'
import type { AudioLanguage, PlaybackStatus, Player, TimeRange } from '../engine/engine'
import { isPresentedNatively } from '../engine/native-captions'
import type { QualityLevel, QualitySelection } from '../engine/quality'
import {
	readAmbient,
	readCaptionStyle,
	readProtocol,
	readVolume,
	writeAmbient,
	writeCaptionStyle,
	writeProtocol,
	writeVolume,
	type PlaybackKind,
} from '../engine/storage'
import type { PlayerHeatmap } from '../heatmap'
import type { Protocol } from '../playback'
import type { PlayerStoryboard } from '../storyboard'
import type { TranscriptCue, TranscriptTrack } from '../transcript'
import { chooseFullscreen, type FullscreenChoice } from './fullscreen'
import { autoSkipTarget, promptSkipAt, type SkipRange } from './skip-ranges'
import { nextSkipRun, type SkipRun, type SkipSide } from './skip-run'

/** How long after the last arrow press the skip indicator fades and the running total resets. */
const SKIP_IDLE_MS = 800

/** How long after the last pointer activity the controls hide. */
const IDLE_MS = 2500

/** Playback rate while a press-and-hold is active. */
export const HOLD_RATE = 2

/** The playback rates the settings menu and the keyboard offer. */
export const SPEEDS = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2]

/** How long the speed indicator stays after a keyboard change. */
const SPEED_REVEAL_MS = 800

/** How long an announcement stays in the live region; emptied after, so the same one is read again. */
const ANNOUNCE_MS = 1500

/** The frame rate to step by when the manifest doesn't say. */
const DEFAULT_FPS = 30

/** A pause this close before leaving iOS native fullscreen came from the exit, not the viewer. */
const NATIVE_EXIT_PAUSE_MS = 500

/** How long the volume range stays out after a keyboard change. */
const VOLUME_REVEAL_MS = 1500

/** The picture's shape until the video reports its own. */
const DEFAULT_RATIO = 16 / 9

/** How often a position is offered for saving while the video plays. */
const POSITION_INTERVAL_MS = 10_000

/** Whether the video is in its native fullscreen (iPhone only). */
function isNativeFullscreen(video: HTMLVideoElement | null): boolean {
	return (
		video !== null &&
		'webkitDisplayingFullscreen' in video &&
		video.webkitDisplayingFullscreen === true
	)
}

/** The root goes fullscreen where the Fullscreen API exists (overlays stay); iPhone only has the video's native fullscreen. */
function isFullscreen(root: HTMLElement, video: HTMLVideoElement | null): boolean {
	return document.fullscreenElement === root || isNativeFullscreen(video)
}

/** The TypeScript DOM lib has it everywhere, but older browsers don't. */
function screenOrientation(): ScreenOrientation | undefined {
	return screen.orientation
}

/** Phones rotate the picture to fill the screen, as native players do, so the screen follows the video's shape. */
function lockOrientation(video: HTMLVideoElement | null): void {
	const orientation = screenOrientation()

	if (!(
		orientation !== undefined &&
		'lock' in orientation &&
		// oxlint-disable-next-line anti-slop/no-runtime-typeof -- lock is missing from the TypeScript DOM lib and from many browsers.
		typeof orientation.lock === 'function'
	)) {
		return
	}

	const landscape = video === null || video.videoWidth >= video.videoHeight

	orientation.lock(landscape ? 'landscape' : 'portrait').catch(() => {
		// Desktops and browsers without orientation lock reject; the device keeps its own rotation.
	})
}

/** Hands the screen back to the device's own rotation, since a lock would outlive the fullscreen. */
function unlockOrientation(): void {
	const orientation = screenOrientation()

	if (
		orientation !== undefined &&
		'unlock' in orientation &&
		// oxlint-disable-next-line anti-slop/no-runtime-typeof -- unlock is missing from the TypeScript DOM lib and from many browsers.
		typeof orientation.unlock === 'function'
	) {
		try {
			orientation.unlock()
		} catch {
			// `unlock` throws while the page is hidden, which must not stop the caller's cleanup.
		}
	}
}

/** Whether the video can go into Apple's native fullscreen, which replaces every custom control. */
function canEnterNativeFullscreen(
	video: HTMLVideoElement | null,
): video is HTMLVideoElement & { webkitEnterFullscreen: () => void } {
	return (
		video !== null &&
		'webkitSupportsFullscreen' in video &&
		video.webkitSupportsFullscreen === true &&
		'webkitEnterFullscreen' in video &&
		// oxlint-disable-next-line anti-slop/no-runtime-typeof
		typeof video.webkitEnterFullscreen === 'function'
	)
}

/** What this environment gets: the Fullscreen API on the root, or on iPhone the native player or the in-page mode. */
function fullscreenChoice(video: HTMLVideoElement | null): FullscreenChoice {
	return chooseFullscreen({
		fullscreenEnabled: document.fullscreenEnabled,
		nativeSupported: canEnterNativeFullscreen(video),
		standalone: matchMedia('(display-mode: standalone)').matches,
	})
}

async function requestFullscreen(root: HTMLElement, video: HTMLVideoElement | null): Promise<void> {
	await root.requestFullscreen()

	// It can have ended by now, and nothing would unlock the screen after it.
	if (document.fullscreenElement === root) {
		lockOrientation(video)
	}
}

async function exitFullscreen(video: HTMLVideoElement | null): Promise<void> {
	if (document.fullscreenElement) {
		await document.exitFullscreen()
	} else if (
		video !== null &&
		isNativeFullscreen(video) &&
		'webkitExitFullscreen' in video &&
		// oxlint-disable-next-line anti-slop/no-runtime-typeof
		typeof video.webkitExitFullscreen === 'function'
	) {
		// oxlint-disable-next-line typescript/no-unsafe-call
		video.webkitExitFullscreen()
	}
}

/** `paused` shows the pause icon, `playing` sends it off; null shows nothing. */
export type PlayPauseState = 'paused' | 'playing' | null

/** The frames the seek bar previews, and where their sheets load from. */
export interface StoryboardSource extends PlayerStoryboard {
	/** A sheet's URL, with `{sheet}` in place of its index. */
	sheetUrl: string
}

/**
 * A range the seek bar draws, registered by whatever declares it: a chapter without `color`, a
 * marked range (a SponsorBlock segment) with it. A marked range with no length is a point.
 */
export interface ProgressSegment {
	start: number
	end: number
	/** What the hover pill names there. */
	label?: string | undefined
	/** A CSS color. */
	color?: string | undefined
}

/** One video to play. Everything else about the player is fixed for its lifetime (`PlayerOptions`). */
export interface PlayerSpec {
	videoId: string
	/** Known before the engine loads, so a live stream never flashes a timer. A `station` has nothing to seek. */
	type: 'video' | 'short' | 'vod' | 'livestream' | 'station'
	title: string
	/** The image shown before the video's first frame. */
	poster: string
	/** The frames the seek bar previews; null or missing shows none. */
	storyboard?: StoryboardSource | null
	/** How often each moment is replayed, drawn over the seek bar; null or missing shows no graph. */
	heatmap?: PlayerHeatmap | null
	/** The video's caption tracks; none without the player's `loadCues`. */
	captions?: readonly TranscriptTrack[]
	/** Where to start, in seconds; a live stream takes a negative offset from the edge. */
	startTime?: number | undefined
	/** Where to resume, in seconds, unless the viewer had all but finished the video. */
	resumePosition?: number | null
	/** Nobody chose this start (a queue or Autoplay advance), which the engine's quality caps tell apart. */
	autoplayed?: boolean
}

/** What is fixed for the player's lifetime. */
export interface PlayerOptions {
	/** Everything the engine asks the server. */
	backend: PlayerBackend
	seekStep: number
	quality: string
	cellularQuality: string
	minimumQuality: string
	/** Loads what the engine reports playback diagnostics to; it plays without them if this fails. */
	diagnostics?: (() => Promise<DiagnosticsListener>) | undefined
	/** Whether to keep the viewer's position in a video in this browser and resume from it, not from `resumePosition`. */
	localPosition?: ((videoId: string) => boolean) | undefined
	/** The cues of one of a video's caption tracks. */
	loadCues?: ((videoId: string, track: TranscriptTrack) => Promise<TranscriptCue[]>) | undefined
	/** The language of the numbers, durations and language names the player shows. */
	locale?: string
}

/** What the player tells the features around it. */
export interface PlayerEventMap {
	/** A video starts loading, the first one or another in its place. */
	videochange: { videoId: string }
	/** The video plays for the first time. */
	firstplaying: { videoId: string }
	/**
	 * A moment to save the position at: every few seconds of playback, a pause, the end. `leaving`:
	 * the page is being hidden or closed, or another video takes this one's place, so a save can't
	 * wait for one still on its way.
	 */
	position: { videoId: string; seconds: number; leaving: boolean }
	ended: { videoId: string }
}

type PlayerListeners = {
	[Name in keyof PlayerEventMap]: Set<(event: PlayerEventMap[Name]) => void>
}

interface State {
	/** The video that is loaded, or that will load once there is a `<video>`; null before the first one. */
	spec: PlayerSpec | null
	currentTime: number
	paused: boolean
	ended: boolean
	volume: number
	muted: boolean
	buffered: { start: number; end: number }[]
	status: PlaybackStatus
	error: string | null
	live: boolean
	seekRange: TimeRange
	/** Seconds from the seek-range end within which live playback counts as at the edge. */
	liveEdgeSlack: number
	liveStale: boolean
	ambientLight: boolean
	protocol: Protocol | null
	sources: Protocol[]
	qualityLevels: QualityLevel[]
	selectedQuality: QualitySelection | null
	/** The caption track shown; null when captions are off. */
	captionTrack: TranscriptTrack | null
	/** The cues of `captionTrack`; empty while they load. */
	cues: TranscriptCue[]
	captionAnchor: CaptionAnchor
	captionStyle: CaptionStyle
	audioLanguages: AudioLanguage[]
	playbackRate: number
	/** A press-and-hold is playing at `HOLD_RATE`. */
	speedHeld: boolean
	/** The rate the running hold plays at: `HOLD_RATE`, or what a finger slid it to. */
	heldRate: number
	/** The speed indicator shows: during a hold, and for a moment after a keyboard change. */
	speedRevealed: boolean
	/** The rate the speed indicator shows, kept while it fades out. */
	revealedRate: number
	/** What the live region says; empty most of the time. */
	announcement: string
	fullscreen: boolean
	/** The player root fills the viewport itself, because the Fullscreen API is missing. Implies `fullscreen`. */
	inPageFullscreen: boolean
	/** What the fullscreen button gives; see `chooseFullscreen`. Read again at load, since a video only reports native support once it has metadata. */
	fullscreenKind: FullscreenChoice['kind']
	/** The other fullscreen the settings menu offers as a row. */
	fullscreenRow: FullscreenChoice['row']
	pipAvailable: boolean
	pip: boolean
	/** The browser presents the video outside the page (see `isPresentedNatively`), where no overlay is drawn. */
	presentedNatively: boolean
	airplayAvailable: boolean
	airplay: boolean
	loop: boolean
	idle: boolean
	volumeRevealed: boolean
	/** The settings menu is open, so overlays above the control bar stand aside. */
	menuOpen: boolean
	skip: SkipRun | null
	playPause: PlayPauseState
	/** What the seek bar draws, as its declarations register. */
	segments: readonly ProgressSegment[]
	/** The ranges `Player.Skip` declares. */
	skips: readonly SkipRange[]
	video: HTMLVideoElement | null
	root: HTMLElement | null
	/** The `<video>` and the tap surface over it, as `Player.Video` renders them. */
	videoElement: HTMLVideoElement | null
	surface: HTMLElement | null
	/** The video element's box; the picture is the largest `ratio` box that fits it. */
	areaWidth: number
	areaHeight: number
	/** The picture's aspect ratio: 16:9 until the video says otherwise. */
	ratio: number
}

export class PlayerState {
	readonly #s = reactive<State>({
		spec: null,
		currentTime: 0,
		paused: true,
		ended: false,
		volume: 1,
		muted: false,
		buffered: [],
		status: 'loading',
		error: null,
		live: false,
		seekRange: { start: 0, end: 0 },
		liveEdgeSlack: 0,
		liveStale: false,
		ambientLight: true,
		protocol: null,
		sources: [],
		qualityLevels: [],
		selectedQuality: null,
		captionTrack: null,
		cues: [],
		captionAnchor: DEFAULT_CAPTION_ANCHOR,
		captionStyle: DEFAULT_CAPTION_STYLE,
		audioLanguages: [],
		playbackRate: 1,
		speedHeld: false,
		heldRate: HOLD_RATE,
		speedRevealed: false,
		revealedRate: HOLD_RATE,
		announcement: '',
		fullscreen: false,
		inPageFullscreen: false,
		fullscreenKind: 'api',
		fullscreenRow: null,
		pipAvailable: false,
		pip: false,
		presentedNatively: false,
		airplayAvailable: false,
		airplay: false,
		loop: false,
		idle: false,
		volumeRevealed: false,
		menuOpen: false,
		skip: null,
		playPause: null,
		segments: [],
		skips: [],
		video: null,
		root: null,
		videoElement: null,
		surface: null,
		areaWidth: 0,
		areaHeight: 0,
		ratio: DEFAULT_RATIO,
	})

	/** How many parts take touches on the picture; see `takeTaps`. */
	#tapParts = 0

	readonly #listeners: PlayerListeners = {
		videochange: new Set(),
		firstplaying: new Set(),
		position: new Set(),
		ended: new Set(),
	}

	/** The headers a request to the server carries: the backend's access. */
	public requestHeaders(): Record<string, string> {
		return this.#backend.headers()
	}

	/** What the seek bar draws: every registered segment, in no order. */
	public get segments(): readonly ProgressSegment[] {
		return this.#s.segments
	}

	/** Draws `segment` on the seek bar until the returned function removes it. */
	public addSegment(segment: ProgressSegment): () => void {
		this.#s.segments = [...this.#s.segments, segment]

		return () => {
			this.#s.segments = this.#s.segments.filter((other) => other !== segment)
		}
	}

	/** Where the chapters start, in order: the segments without a color. */
	public get chapterStarts(): number[] {
		return this.#s.segments
			.filter(({ color }) => color === undefined)
			.map(({ start }) => start)
			.toSorted((a, b) => a - b)
	}

	/** Skips `range` (see `SkipRange`) until the returned function removes it. */
	public addSkip(range: SkipRange): () => void {
		this.#s.skips = [...this.#s.skips, range]

		return () => {
			this.#s.skips = this.#s.skips.filter((other) => other !== range)
		}
	}

	/** Whether a part (`Player.TapSeek`) decides what a touch on the picture does. */
	public get tapsTaken(): boolean {
		return this.#tapParts > 0
	}

	/** Leaves touches on the picture to the caller until the returned function hands them back. */
	public takeTaps(): () => void {
		this.#tapParts += 1

		return () => {
			this.#tapParts -= 1
		}
	}

	/** The `<video>` that `Player.Video` rendered, which the player mounts on; null before it renders. */
	public get videoElement(): HTMLVideoElement | null {
		return this.#s.videoElement
	}

	/** The tap surface over the picture, which the gesture parts attach to; null before it renders. */
	public get surface(): HTMLElement | null {
		return this.#s.surface
	}

	/** Hands the player the `<video>` to mount on and the surface over it; nulls when they go away. */
	public provideVideo(video: HTMLVideoElement | null, surface: HTMLElement | null): void {
		this.#s.videoElement = video
		this.#s.surface = surface
	}

	/** The picture's aspect ratio. */
	public get ratio(): number {
		return this.#s.ratio
	}

	/** Where the picture sits inside the video element's box; null before the box has a size. */
	public get picture(): Box | null {
		return pictureBox(this.#s.areaWidth, this.#s.areaHeight, this.#s.ratio)
	}

	/** The rendered picture's width: the video element's box, narrowed to the picture's ratio. */
	public get pictureWidth(): number {
		return Math.min(this.#s.areaWidth, this.#s.areaHeight * this.#s.ratio)
	}

	/** Records the video element's box, and the picture's ratio once the video reports it. */
	public measurePicture(width: number, height: number, ratio?: number): void {
		this.#s.areaWidth = width
		this.#s.areaHeight = height

		if (ratio !== undefined) {
			this.#s.ratio = ratio
		}
	}

	/** Calls `handler` on every `name` event until the returned function removes it. */
	public on<Name extends keyof PlayerEventMap>(
		name: Name,
		handler: (event: PlayerEventMap[Name]) => void,
	): () => void {
		const listeners: Set<(event: PlayerEventMap[Name]) => void> = this.#listeners[name]

		listeners.add(handler)

		return () => {
			listeners.delete(handler)
		}
	}

	#emit<Name extends keyof PlayerEventMap>(name: Name, event: PlayerEventMap[Name]): void {
		const listeners: Set<(event: PlayerEventMap[Name]) => void> = this.#listeners[name]

		for (const handler of listeners) {
			handler(event)
		}
	}

	/** The mounted `<video>`; null while nothing is mounted. */
	public get video(): HTMLVideoElement | null {
		return this.#s.video
	}

	/** The player's root element; null while nothing is mounted. */
	public get root(): HTMLElement | null {
		return this.#s.root
	}

	/** Where the video is, to save: null before it first plays, while live, or without a time. */
	public position(): number | null {
		if (!this.#played || this.live) {
			return null
		}

		const time =
			this.#engine === null
				? (this.#video?.currentTime ?? this.#s.currentTime)
				: this.#engine.position()

		return time !== null && Number.isFinite(time) ? Math.max(0, time) : null
	}

	// <video> bindings
	// oxlint-disable-next-line typescript/explicit-member-accessibility
	get currentTime(): number {
		return this.#s.currentTime
	}
	// oxlint-disable-next-line typescript/explicit-member-accessibility
	get paused(): boolean {
		return this.#s.paused
	}
	// oxlint-disable-next-line typescript/explicit-member-accessibility
	get ended(): boolean {
		return this.#s.ended
	}
	// oxlint-disable-next-line typescript/explicit-member-accessibility
	get volume(): number {
		return this.#s.volume
	}
	// oxlint-disable-next-line typescript/explicit-member-accessibility
	get muted(): boolean {
		return this.#s.muted
	}
	// oxlint-disable-next-line typescript/explicit-member-accessibility
	get buffered(): { start: number; end: number }[] {
		return this.#s.buffered
	}
	// From the engine
	// oxlint-disable-next-line typescript/explicit-member-accessibility
	get status(): PlaybackStatus {
		return this.#s.status
	}
	// oxlint-disable-next-line typescript/explicit-member-accessibility
	get error(): string | null {
		return this.#s.error
	}
	// oxlint-disable-next-line typescript/explicit-member-accessibility
	get live(): boolean {
		return this.#s.live
	}
	// oxlint-disable-next-line typescript/explicit-member-accessibility
	get seekRange(): TimeRange {
		return this.#s.seekRange
	}
	/** The viewer's choice of the glow around the player, remembered across visits. */
	// oxlint-disable-next-line typescript/explicit-member-accessibility
	get ambientLight(): boolean {
		return this.#s.ambientLight
	}
	/** The protocol in use, once the video has loaded. */
	// oxlint-disable-next-line typescript/explicit-member-accessibility
	get protocol(): Protocol | null {
		return this.#s.protocol
	}
	/** Every protocol the video can be played over. */
	// oxlint-disable-next-line typescript/explicit-member-accessibility
	get sources(): Protocol[] {
		return this.#s.sources
	}
	// oxlint-disable-next-line typescript/explicit-member-accessibility
	get qualityLevels(): QualityLevel[] {
		return this.#s.qualityLevels
	}
	// oxlint-disable-next-line typescript/explicit-member-accessibility
	get selectedQuality(): QualitySelection | null {
		return this.#s.selectedQuality
	}
	/** Id of the shown caption track (see `textTracks`); null when captions are off. */
	// oxlint-disable-next-line typescript/explicit-member-accessibility
	get activeTextTrack(): number | null {
		const { captionTrack } = this.#s

		return captionTrack === null ? null : this.#captionTracks.indexOf(captionTrack)
	}
	/**
	 * The caption lines the page draws now, oldest first. None while captions are off or still
	 * loading, and none while the browser presents the video itself and draws them (`nativeCaptionCues`).
	 */
	// oxlint-disable-next-line typescript/explicit-member-accessibility
	get captionLines(): string[] {
		return this.#s.presentedNatively ? [] : linesAt(this.#s.cues, this.#s.currentTime)
	}
	/** Where the viewer put the captions, kept for this player's lifetime through track changes and Off. */
	public get captionAnchor(): CaptionAnchor {
		return this.#s.captionAnchor
	}
	public get captionStyle(): CaptionStyle {
		return this.#s.captionStyle
	}
	/** The cues the browser draws: the shown track's while it presents the video outside the page, else none. */
	// oxlint-disable-next-line typescript/explicit-member-accessibility
	get nativeCaptionCues(): readonly TranscriptCue[] {
		return this.#s.presentedNatively ? this.#s.cues : []
	}
	// oxlint-disable-next-line typescript/explicit-member-accessibility
	get audioLanguages(): AudioLanguage[] {
		return this.#s.audioLanguages
	}
	// oxlint-disable-next-line typescript/explicit-member-accessibility
	get playbackRate(): number {
		return this.#s.playbackRate
	}
	/** Whether a press-and-hold is playing at `HOLD_RATE`. */
	// oxlint-disable-next-line typescript/explicit-member-accessibility
	get speedHeld(): boolean {
		return this.#s.speedHeld
	}
	/** The rate the running hold plays at. */
	// oxlint-disable-next-line typescript/explicit-member-accessibility
	get heldRate(): number {
		return this.#s.heldRate
	}
	/** Whether the speed indicator shows: during a hold, and for a moment after a keyboard change. */
	public get speedRevealed(): boolean {
		return this.#s.speedHeld || this.#s.speedRevealed
	}
	/** The rate the speed indicator shows. */
	public get revealedRate(): number {
		return this.#s.revealedRate
	}
	/** What a key just changed, for a polite live region. */
	public get announcement(): string {
		return this.#s.announcement
	}
	// UI
	// oxlint-disable-next-line typescript/explicit-member-accessibility
	get fullscreen(): boolean {
		return this.#s.fullscreen
	}
	/** True while the root fills the viewport itself (no Fullscreen API). */
	// oxlint-disable-next-line typescript/explicit-member-accessibility
	get inPageFullscreen(): boolean {
		return this.#s.inPageFullscreen
	}
	/** What the fullscreen button gives. Known after mount: the server cannot tell. */
	// oxlint-disable-next-line typescript/explicit-member-accessibility
	get fullscreenKind(): FullscreenChoice['kind'] {
		return this.#s.fullscreenKind
	}
	/** The other fullscreen the settings menu offers as a row, if any. Known after mount. */
	// oxlint-disable-next-line typescript/explicit-member-accessibility
	get fullscreenRow(): FullscreenChoice['row'] {
		return this.#s.fullscreenRow
	}
	/** Known after mount: the server cannot tell. */
	// oxlint-disable-next-line typescript/explicit-member-accessibility
	get pipAvailable(): boolean {
		return this.#s.pipAvailable
	}
	// oxlint-disable-next-line typescript/explicit-member-accessibility
	get pip(): boolean {
		return this.#s.pip
	}
	/*
	 * Safari's own signal. The engine keeps remote playback enabled and adds an HLS `<source>` for
	 * the receiver whenever `Playback.airplay` is set, so the button appears for every video the
	 * direct client plays.
	 */
	public get airplayAvailable(): boolean {
		return this.#s.airplayAvailable
	}
	public get airplay(): boolean {
		return this.#s.airplay
	}
	// oxlint-disable-next-line typescript/explicit-member-accessibility
	get loop(): boolean {
		return this.#s.loop
	}
	// oxlint-disable-next-line typescript/explicit-member-accessibility
	get idle(): boolean {
		return this.#s.idle
	}
	/** True for a moment after the volume changes from the keyboard. */
	// oxlint-disable-next-line typescript/explicit-member-accessibility
	get volumeRevealed(): boolean {
		return this.#s.volumeRevealed
	}
	// oxlint-disable-next-line typescript/explicit-member-accessibility
	get menuOpen(): boolean {
		return this.#s.menuOpen
	}
	/** Whether the controls are out of sight: idle while playing, with no menu open. */
	// oxlint-disable-next-line typescript/explicit-member-accessibility
	get controlsHidden(): boolean {
		return this.#s.idle && !this.paused && !this.#s.menuOpen
	}

	// oxlint-disable-next-line typescript/explicit-member-accessibility, typescript/explicit-module-boundary-types
	setMenuOpen(open: boolean) {
		this.#s.menuOpen = open
	}

	// oxlint-disable-next-line typescript/explicit-member-accessibility
	get skip(): SkipRun | null {
		return this.#s.skip
	}
	/**
	 * Follows the video rather than the space key, so clicks and the control bar show it too. Playing
	 * only sends off an icon that is showing: autoplay and replays after the end stay clean.
	 */
	// oxlint-disable-next-line typescript/explicit-member-accessibility
	get playPause(): PlayPauseState {
		return this.#s.playPause
	}

	// oxlint-disable-next-line typescript/explicit-member-accessibility, typescript/explicit-module-boundary-types
	get busy() {
		return this.status === 'loading' || this.status === 'buffering'
	}
	// oxlint-disable-next-line typescript/explicit-member-accessibility, typescript/explicit-module-boundary-types
	get atLiveEdge() {
		return (
			this.live &&
			!this.#s.liveStale &&
			this.currentTime >= this.seekRange.end - this.#s.liveEdgeSlack
		)
	}
	/** Whether a load could still start the video by itself; before there is an engine, unless it failed to come. */
	public get settling(): boolean {
		return this.#engine?.loading ?? this.status !== 'error'
	}
	/** Keeps the paused video paused, also when a receiver that failed to start it leaves. */
	public stayPaused(): void {
		this.#engine?.stayPaused()
	}
	/** The loaded video's id; null before the first `load`. */
	public get videoId(): string | null {
		return this.#s.spec?.videoId ?? null
	}
	/** The loaded video's title; empty before the first `load`. */
	public get title(): string {
		return this.#s.spec?.title ?? ''
	}
	/** The image shown before the video's first frame, and behind the glow until it samples one. */
	public get poster(): string {
		return this.#s.spec?.poster ?? ''
	}
	/** The frames the seek bar previews. */
	public get storyboard(): StoryboardSource | null {
		return this.#s.spec?.storyboard ?? null
	}
	/** The "Most replayed" graph over the seek bar. */
	public get heatmap(): PlayerHeatmap | null {
		return this.#s.spec?.heatmap ?? null
	}
	/** A 24/7 stream. */
	public get station(): boolean {
		return this.#s.spec?.type === 'station'
	}
	public get canSeek(): boolean {
		return !this.station
	}
	/** The caption tracks the settings menu lists; `id` is the track's place in the video's `captions`. */
	public get textTracks(): readonly { id: number; label: string }[] {
		return this.#captionTracks.map((track, id) => ({ id, label: trackLabel(track) }))
	}
	get #captionTracks(): readonly TranscriptTrack[] {
		return this.#loadCues === undefined ? [] : (this.#s.spec?.captions ?? [])
	}

	/** Whether there is something to control: keys and clicks do nothing before a load or after a failure. */
	// oxlint-disable-next-line typescript/explicit-member-accessibility, typescript/explicit-module-boundary-types
	get playable() {
		return this.status === 'ready' || this.status === 'buffering'
	}

	// oxlint-disable-next-line typescript/explicit-member-accessibility
	readonly seekStep: number
	// oxlint-disable-next-line typescript/explicit-member-accessibility
	readonly quality: string
	// oxlint-disable-next-line typescript/explicit-member-accessibility
	readonly cellularQuality: string
	// oxlint-disable-next-line typescript/explicit-member-accessibility
	readonly minimumQuality: string
	// oxlint-disable-next-line typescript/explicit-member-accessibility
	readonly localPosition: (videoId: string) => boolean
	readonly #loadCues: PlayerOptions['loadCues']

	public readonly locale: string
	/** Selects a caption track of the mounted video; null while nothing is mounted. */
	#selectCaptions: ((track: TranscriptTrack | null) => Promise<void>) | null = null

	#video: HTMLVideoElement | null = null
	#root: HTMLElement | null = null
	#engine: Player | null = null
	/** Tears down the playing video; null while nothing is mounted. */
	#stop: (() => void) | null = null
	/** Settles once the engines of earlier videos have let go of the `<video>`; null before there was one. */
	#released: Promise<unknown> | null = null
	readonly #backend: PlayerBackend
	readonly #diagnostics: (() => Promise<DiagnosticsListener>) | undefined
	/** The mounted video has played. */
	#played = false
	#skipTimer: ReturnType<typeof setTimeout> | undefined
	#idleTimer: ReturnType<typeof setTimeout> | undefined
	#restoreRate = 1
	#volumeTimer: ReturnType<typeof setTimeout> | undefined
	#speedTimer: ReturnType<typeof setTimeout> | undefined
	#announceTimer: ReturnType<typeof setTimeout> | undefined
	/** The caption track shown last, which `toggleCaptions` brings back. */
	#lastTextTrack = 0
	/** Whether captions were asked for: then a track that goes away failed to load. */
	#captionsWanted = false
	/** Expected from the page before the engine knows, so a live stream never flashes a timer. */
	get #liveHint(): boolean {
		return this.#s.spec?.type === 'livestream'
	}
	/** Whether the page expects a live stream: the saved protocol is kept per kind. */
	get #kind(): PlaybackKind {
		return this.#liveHint || this.station ? 'live' : 'vod'
	}

	// oxlint-disable-next-line typescript/explicit-member-accessibility
	constructor(options: PlayerOptions) {
		this.#backend = options.backend
		this.#loadCues = options.loadCues
		this.locale = options.locale ?? 'en'
		this.#diagnostics = options.diagnostics
		this.seekStep = options.seekStep
		this.#s.ambientLight = readAmbient()
		this.#s.captionStyle = readCaptionStyle()
		this.quality = options.quality
		this.cellularQuality = options.cellularQuality
		this.minimumQuality = options.minimumQuality
		this.localPosition = options.localPosition ?? (() => true)
		const saved = readVolume()
		this.#s.volume = saved.level
		this.#s.muted = saved.muted
	}

	/**
	 * Plays `spec`, now or once `mount` gives the player its `<video>`. Another video takes the place
	 * of the loaded one on the same `<video>`; the loaded one again changes nothing.
	 */
	public load(spec: PlayerSpec): void {
		const { videoId } = this

		if (spec.videoId === videoId) {
			return
		}

		// Also without a `<video>`: the old video's position outlives it, and must not pass for the new one's.
		const seconds = this.position()

		this.#stop?.()
		this.#played = false

		// A copy, so a caller changing its object can't rename the video that plays.
		this.#s.spec = { ...spec }
		this.#s.live = this.#liveHint

		// Once the new video is the loaded one: a listener may load yet another.
		if (videoId !== null && seconds !== null) {
			this.#emit('position', { videoId, seconds, leaving: true })
		}

		// Such a listener's video has started already.
		if (this.#stop === null) {
			this.#start()
		}
	}

	/** Gives the player its `<video>` and root element, which outlive the videos; returns the teardown. */
	public mount(video: HTMLVideoElement, root: HTMLElement): () => void {
		this.#video = video
		this.#root = root
		this.#s.video = video
		this.#s.root = root
		const unwatch = this.#watchPresentation(video, root)
		this.#start()

		return () => {
			this.#stop?.()
			unwatch()

			// The `fullscreenchange` of a root removed in fullscreen comes too late for the listener.
			if (this.#s.fullscreen) {
				unlockOrientation()
			}

			clearTimeout(this.#idleTimer)
			clearTimeout(this.#volumeTimer)
			this.#video = null
			this.#root = null
			this.#s.video = null
			this.#s.root = null
			this.#s.fullscreen = false
			this.#s.inPageFullscreen = false
			this.#s.pip = false
			this.#s.presentedNatively = false
			this.#s.airplayAvailable = false
			this.#s.airplay = false
		}
	}

	/** Follows where the `<video>` is shown, which changing the video leaves alone. Returns the remover. */
	#watchPresentation(video: HTMLVideoElement, root: HTMLElement): () => void {
		this.#readFullscreenChoice(video)
		this.#s.pipAvailable = document.pictureInPictureEnabled
		this.#s.pip = document.pictureInPictureElement === video
		this.#s.presentedNatively = isPresentedNatively(video)
		this.#s.airplayAvailable = false
		this.#s.airplay = isWirelessTarget(video)

		/*
		 * Closing iOS native fullscreen with the X button (or a swipe down) pauses the video on purpose:
		 * WebKit's `shouldExitFullscreenWithReason` calls `pause()` for `DoneButtonTapped`, then exits, so
		 * the `pause` event lands while still in fullscreen, right before `webkitendfullscreen`. A pause
		 * that close to the exit is undone; one the viewer made earlier in fullscreen is kept.
		 */
		let nativeFullscreen = false
		let nativePauseAt = Number.NEGATIVE_INFINITY

		function onPause() {
			if (nativeFullscreen) {
				nativePauseAt = performance.now()
			}
		}

		const onFullscreen = () => {
			this.#s.fullscreen = document.fullscreenElement === root

			if (!this.#s.fullscreen) {
				unlockOrientation()
			}
		}

		const onPresentationMode = () => {
			this.#s.presentedNatively = isPresentedNatively(video)
		}

		const onWebkitBeginFullscreen = () => {
			nativeFullscreen = true
			this.#s.fullscreen = true
			onPresentationMode()
		}

		const onWebkitEndFullscreen = () => {
			nativeFullscreen = false
			this.#s.fullscreen = false
			onPresentationMode()

			if (
				video.paused &&
				!video.ended &&
				performance.now() - nativePauseAt < NATIVE_EXIT_PAUSE_MS
			) {
				// oxlint-disable-next-line eslint/no-void
				void video.play()
			}
		}

		const onAirplayAvailability = (event: Event) => {
			this.#s.airplayAvailable = 'availability' in event && event.availability === 'available'
		}

		const onAirplayTarget = () => {
			this.#s.airplay = isWirelessTarget(video)
		}

		const events = {
			pause: onPause,
			enterpictureinpicture: () => (this.#s.pip = true),
			leavepictureinpicture: () => (this.#s.pip = false),
			loadedmetadata: () => {
				this.#readFullscreenChoice(video)

				// Another video can have another shape.
				if (document.fullscreenElement === root) {
					lockOrientation(video)
				}
			},
			webkitbeginfullscreen: onWebkitBeginFullscreen,
			webkitendfullscreen: onWebkitEndFullscreen,
			webkitpresentationmodechanged: onPresentationMode,
			webkitplaybacktargetavailabilitychanged: onAirplayAvailability,
			webkitcurrentplaybacktargetiswirelesschanged: onAirplayTarget,
		}

		for (const [name, handler] of Object.entries(events)) {
			// oxlint-disable-next-line typescript/strict-void-return
			video.addEventListener(name, handler)
		}

		document.addEventListener('fullscreenchange', onFullscreen)

		return () => {
			for (const [name, handler] of Object.entries(events)) {
				// oxlint-disable-next-line typescript/strict-void-return
				video.removeEventListener(name, handler)
			}

			document.removeEventListener('fullscreenchange', onFullscreen)
		}
	}

	/** Lazy-imports the engine and plays the loaded video, once there is one and a `<video>` to play it on. */
	#start(): void {
		const video = this.#video
		const { spec } = this.#s

		if (video !== null && spec !== null) {
			this.#stop = this.#play(video, spec)
			// Once it can be torn down: a listener may load yet another video.
			this.#emit('videochange', { videoId: spec.videoId })
		}
	}

	/** Plays `spec` on `video`; returns the teardown. */
	// oxlint-disable-next-line eslint/max-lines-per-function, eslint/max-statements
	#play(video: HTMLVideoElement, spec: PlayerSpec): () => void {
		const { videoId } = spec
		this.#played = false
		let cancelled = false

		this.#s.currentTime = 0
		this.#s.paused = true
		this.#s.ended = false
		this.#s.buffered = []
		this.#s.seekRange = { start: 0, end: 0 }
		this.#s.ratio = DEFAULT_RATIO
		this.#s.status = 'loading'
		this.#s.error = null
		this.#s.live = this.#liveHint
		this.#s.protocol = null
		this.#s.sources = []
		this.#s.loop = false
		this.#s.speedHeld = false

		const selectCaptions = captionSelector(
			async (track) => this.#loadCues?.(videoId, track) ?? [],
			({ track, cues }) => {
				this.#s.captionTrack = track
				this.#s.cues = cues

				if (track === null && this.#captionsWanted) {
					this.#captionsWanted = false
					this.announce('Captions failed to load')
				}
			},
		)

		this.#selectCaptions = selectCaptions

		const sync = () => {
			this.#s.currentTime = video.currentTime
			this.#s.paused = video.paused
			this.#s.ended = video.ended
			this.#refreshRange()
			this.#s.buffered = Array.from({ length: video.buffered.length }, (_, i) => ({
				start: video.buffered.start(i),
				end: video.buffered.end(i),
			}))
		}

		const onVolume = () => {
			this.#s.volume = video.volume
			this.#s.muted = video.muted
		}

		const onPause = () => {
			sync()
			this.#s.playPause = video.ended ? null : 'paused'
		}

		/* Playback running arms the hide timer, which only pointer activity did before: a touch screen
		   never moves a pointer. Hidden controls stay hidden, so a stall's resume doesn't reveal them. */
		const onPlaying = () => {
			sync()

			// Safari fires this for an autoplay it blocked too, paused and still at 0.
			if (!this.#played && !video.paused) {
				this.#played = true
				this.#emit('firstplaying', { videoId })
			}

			if (!this.#s.idle) {
				this.wake()
			}
		}

		const onPlay = () => {
			sync()
			this.#s.playPause &&= 'playing'
		}

		/*
		 * Safari's PiP "back to tab" button does nothing once the video has ended (a WebKit bug),
		 * so the window would stay stuck open.
		 */
		const onEnded = () => {
			sync()
			this.#emit('ended', { videoId })

			// A listener loaded another video, which keeps the window.
			if (cancelled) {
				return
			}

			if (document.pictureInPictureElement === video) {
				document.exitPictureInPicture().catch(invariant.error)
			}
		}

		const videoEvents = {
			timeupdate: sync,
			progress: sync,
			durationchange: sync,
			seeked: sync,
			playing: onPlaying,
			ended: onEnded,
			pause: onPause,
			play: onPlay,
			volumechange: onVolume,
		}

		let unlisten: (() => void) | null = null

		// Once the last video's engine is off the element, whose events until then are still that video's.
		const listen = () => {
			video.loop = false
			video.playbackRate = 1
			/* Before playback starts, so a saved mute never lets a blip of sound through. */
			const saved = readVolume()
			video.volume = saved.level
			video.muted = saved.muted
			onVolume()

			for (const [name, handler] of Object.entries(videoEvents)) {
				video.addEventListener(name, handler)
			}

			const stopOffering = this.#offerPositions(video, videoId)
			const stopSkipping = this.#autoSkip(video)
			sync()

			unlisten = () => {
				for (const [name, handler] of Object.entries(videoEvents)) {
					video.removeEventListener(name, handler)
				}

				stopOffering()
				stopSkipping()
			}
		}

		if (this.#released === null) {
			listen()
		}

		// An engine reports a little more while it lets go, when the next video may be on screen.
		function ifCurrent<Args extends unknown[]>(handler: (...args: Args) => void) {
			return (...args: Args) => {
				if (!cancelled) {
					handler(...args)
				}
			}
		}

		Promise.all([
			import('../engine/engine'),
			// Diagnostics never stop playback: without them, the engine plays on.
			this.#diagnostics?.().catch(() => null),
			this.#released,
		])
			.then(async ([{ Player }, diagnostics]) => {
				if (cancelled) {
					return
				}

				if (unlisten === null) {
					listen()
				}

				const { localPosition } = this

				const engine = new Player(
					video,
					this.#backend,
					{
						onStatus: ifCurrent((status) => {
							this.#s.status = status

							if (status === 'ready' || status === 'loading') {
								this.#s.error = null
							}
						}),
						onError: ifCurrent((message) => {
							this.#s.error = message
						}),
						onLive: ifCurrent((live) => {
							this.#s.live = live
							this.#refreshRange()
						}),
						onQualityLevels: ifCurrent((levels, selected) => {
							this.#s.qualityLevels = levels
							this.#s.selectedQuality = selected
						}),
						onTracks: ifCurrent((info) => {
							this.#s.audioLanguages = info.audioLanguages
						}),
						onPlaybackRate: ifCurrent((rate) => {
							this.#s.playbackRate = rate
						}),
						onProtocol: ifCurrent((protocol, sources) => {
							this.#s.protocol = protocol
							this.#s.sources = sources
						}),
					},
					{
						preferred: this.quality,
						cellular: this.cellularQuality,
						minimum: this.minimumQuality,
					},
					{
						// Read at each save: a private session can start while the video is loaded.
						get local() {
							return localPosition(videoId)
						},
						resume:
							spec.resumePosition === undefined || spec.resumePosition === null
								? null
								: { videoId, seconds: spec.resumePosition },
					},
					diagnostics ?? undefined,
				)

				this.#engine = engine

				if (spec.autoplayed === true) {
					engine.markAutoplayed()
				}

				await engine.load(videoId, spec.startTime, readProtocol(this.#kind))
			})
			.catch((error) => {
				if (cancelled) {
					return
				}

				invariant.error('[player] engine failed to load', error)
				this.#s.status = 'error'
				this.#s.error = 'Player failed to load'
			})

		return () => {
			cancelled = true
			this.#stop = null
			// It outlives the engine, which alone knows it during a reload.
			this.#s.currentTime = this.position() ?? this.#s.currentTime
			unlisten?.()
			clearTimeout(this.#skipTimer)

			if (this.#engine !== null) {
				// The next video waits for this, and an engine only exists once the ones before it let go.
				this.#released = this.#engine
					.dispose()
					// oxlint-disable-next-line typescript/no-confusing-void-expression
					.catch((error) => invariant.error('[player] engine dispose failed', error))
				this.#engine = null
			}

			this.#s.skip = null
			this.#s.playPause = null
			this.#s.qualityLevels = []
			this.#s.selectedQuality = null
			this.#resetTracks()
			this.#lastTextTrack = 0
			this.#captionsWanted = false
			// Off, which also drops the answer of a load still on its way: the cues were this video's.
			// oxlint-disable-next-line eslint/no-void -- Selecting Off requests nothing, so nothing can fail.
			void selectCaptions(null)
			this.#selectCaptions = null
			this.#s.loop = false
		}
	}

	/** Offers the position for saving, if there is one to save. */
	#offerPosition(videoId: string, leaving: boolean): void {
		const seconds = this.position()

		if (seconds !== null) {
			this.#emit('position', { videoId, seconds, leaving })
		}
	}

	/**
	 * Offers the position for saving: every few seconds of steady playback, at a pause or the end,
	 * and as the page is hidden or closed. Returns the remover.
	 */
	#offerPositions(video: HTMLVideoElement, videoId: string): () => void {
		const offer = (leaving: boolean) => {
			this.#offerPosition(videoId, leaving)
		}

		function onStop() {
			offer(false)
		}

		/* The page is going away. Mobile browsers often skip `pagehide` when the tab is backgrounded or killed. */
		function onPageHide() {
			offer(true)
		}

		function onVisibilityChange() {
			if (document.visibilityState === 'hidden') {
				offer(true)
			}
		}

		const timer = setInterval(() => {
			if (
				!video.paused &&
				!video.ended &&
				video.readyState >= HTMLMediaElement.HAVE_FUTURE_DATA &&
				video.playbackRate > 0 &&
				!this.busy
			) {
				offer(false)
			}
		}, POSITION_INTERVAL_MS)

		video.addEventListener('pause', onStop)
		video.addEventListener('ended', onStop)
		window.addEventListener('pagehide', onPageHide)
		document.addEventListener('visibilitychange', onVisibilityChange)

		return () => {
			clearInterval(timer)
			video.removeEventListener('pause', onStop)
			video.removeEventListener('ended', onStop)
			window.removeEventListener('pagehide', onPageHide)
			document.removeEventListener('visibilitychange', onVisibilityChange)
		}
	}

	/** Jumps past the auto ranges playback runs into (see `autoSkipTarget`). Returns the remover. */
	#autoSkip(video: HTMLVideoElement): () => void {
		// Where playback stood at the last tick; NaN after a seek, whose landing is the viewer's choice.
		let last = video.currentTime
		let landedAt = Number.NaN

		function onSeeking() {
			last = Number.NaN
		}

		const onTimeUpdate = () => {
			if (video.seeking) {
				return
			}

			const from = last
			last = video.currentTime

			// Repeated ticks at a paused seek landing must not turn it into a fresh range entry.
			if (Number.isNaN(from)) {
				landedAt = last
			}

			const target = video.paused
				? null
				: autoSkipTarget(this.#s.skips, { from, to: last, landedAt })

			if (last !== landedAt) {
				landedAt = Number.NaN
			}

			if (target !== null) {
				this.seekTo(target)
			}
		}

		video.addEventListener('seeking', onSeeking)
		video.addEventListener('timeupdate', onTimeUpdate)

		return () => {
			video.removeEventListener('seeking', onSeeking)
			video.removeEventListener('timeupdate', onTimeUpdate)
		}
	}

	// oxlint-disable-next-line typescript/explicit-member-accessibility, typescript/explicit-module-boundary-types
	togglePlay() {
		const video = this.#video

		if (!video) {
			return
		}

		if (video.paused) {
			// oxlint-disable-next-line eslint/no-empty-function
			video.play().catch(() => {})
		} else {
			video.pause()
		}
	}

	/** Clamped to the seekable range. */
	// oxlint-disable-next-line typescript/explicit-member-accessibility, typescript/explicit-module-boundary-types
	seekTo(time: number) {
		if (!this.canSeek) {
			return
		}

		const video = this.#video

		if (!video) {
			return
		}

		const { start, end } = this.#refreshRange()
		this.#engine?.resetStalls(end - time <= this.#s.liveEdgeSlack)
		this.#refreshRange()
		video.currentTime = Math.min(end, Math.max(start, time))
		this.#s.currentTime = video.currentTime
	}

	/** Seeks to `fraction` of the seekable range, which is the DVR window of a live stream. */
	public seekToFraction(fraction: number): void {
		const { start, end } = this.#refreshRange()

		this.seekTo(start + (end - start) * fraction)
	}

	/** Seeks to the start of the next (1) or previous (-1) chapter, if there is one. */
	public seekChapter(direction: 1 | -1): void {
		const starts = this.chapterStarts.map((start) => ({ start }))
		const index = currentChapterIndex(starts, this.#video?.currentTime ?? 0) + direction
		const target = index < 0 ? undefined : starts.at(index)

		if (target) {
			this.seekTo(target.start)
		}
	}

	/** Moves one frame of the playing format forward (1) or back (-1). */
	public stepFrame(direction: 1 | -1): void {
		if (this.#video) {
			this.seekTo(this.#video.currentTime + direction / (this.#engine?.frameRate() ?? DEFAULT_FPS))
		}
	}

	/** Seeks relative to now. The skip overlay adds up how far the playhead really moved, not the delta asked for. */
	// oxlint-disable-next-line typescript/explicit-member-accessibility, typescript/explicit-module-boundary-types
	seekBy(delta: number) {
		if (!this.canSeek) {
			return
		}

		const video = this.#video

		if (!video) {
			return
		}

		this.#skipAround(delta < 0 ? 'back' : 'forward', () => {
			this.seekTo(video.currentTime + delta)
		})
	}

	/*
	 * Runs a seek and records how far it moved the playhead. `seekTo` clamps and sets `currentTime`
	 * synchronously, so a seek at the start or end moves nothing and adds nothing to the run.
	 */
	#skipAround<Result>(side: SkipSide, seek: () => Result): Result {
		const video = this.#video

		if (!video) {
			return seek()
		}

		const before = video.currentTime
		const result = seek()

		const previous = this.skip
		const run = nextSkipRun(previous, side, Math.abs(video.currentTime - before))

		if (run !== previous) {
			this.#s.skip = run
		}

		/*
		 * Every seek re-arms the timer, so a run keeps adding up until the presses go quiet; a press at a
		 * limit only keeps the total on screen.
		 */
		if (run?.active === true && run.side === side) {
			clearTimeout(this.#skipTimer)
			this.#skipTimer = setTimeout(() => {
				this.#s.skip = this.skip && { ...this.skip, active: false }
			}, SKIP_IDLE_MS)
		}

		return result
	}

	/** A forward gesture (right arrow, a tap on the right): past the prompt range the playhead is in, otherwise by `step` seconds. */
	// oxlint-disable-next-line typescript/explicit-member-accessibility, typescript/explicit-module-boundary-types
	seekForward(step = this.seekStep) {
		const range = this.#video && promptSkipAt(this.#s.skips, this.#video.currentTime)

		if (range) {
			// The jump can be further than a step; the overlay shows it.
			this.#skipAround('forward', () => {
				this.seekTo(range.end)
			})
		} else {
			this.seekBy(step)
		}
	}

	/*
	 * Saved here, not from `volumechange`: that event also fires for SponsorBlock's automatic mute,
	 * which must not outlive the segment.
	 */
	// oxlint-disable-next-line typescript/explicit-member-accessibility, typescript/explicit-module-boundary-types
	setVolume(volume: number) {
		const video = this.#video

		if (!video) {
			return
		}

		video.volume = Math.min(1, Math.max(0, volume))
		video.muted = video.volume === 0
		writeVolume({ level: video.volume, muted: video.muted })
	}

	/** Changes the volume by `delta` (a fraction) and shows the volume range for a moment. */
	// oxlint-disable-next-line typescript/explicit-member-accessibility, typescript/explicit-module-boundary-types
	nudgeVolume(delta: number) {
		// Read the element, not the state: that lags a `volumechange` behind fast key repeats.
		if (this.#video) {
			this.setVolume((this.#video.muted ? 0 : this.#video.volume) + delta)
		}

		this.revealVolume()
	}

	/** Shows the volume range for a moment. */
	public revealVolume(): void {
		this.#s.volumeRevealed = true
		this.wake()
		clearTimeout(this.#volumeTimer)
		// oxlint-disable-next-line typescript/strict-void-return
		this.#volumeTimer = setTimeout(() => (this.#s.volumeRevealed = false), VOLUME_REVEAL_MS)
	}

	// oxlint-disable-next-line typescript/explicit-member-accessibility, typescript/explicit-module-boundary-types
	toggleMute() {
		const video = this.#video

		if (!video) {
			return
		}

		// Only the flag changes, so unmuting brings back the level that was set before muting. The saved
		// level stays too: the element's may be on its way down before a sleep timer's stop.
		video.muted = !video.muted
		writeVolume({ level: readVolume().level, muted: video.muted })
	}

	/** Switches protocol where the viewer is, and remembers the choice for videos of this kind. */
	// oxlint-disable-next-line typescript/explicit-member-accessibility, typescript/explicit-module-boundary-types
	setProtocol(protocol: Protocol) {
		if (!this.#engine || protocol === this.protocol) {
			return
		}

		writeProtocol(this.#kind, protocol)
		// oxlint-disable-next-line eslint/no-void
		void this.#engine.switchProtocol(protocol)
	}

	// oxlint-disable-next-line typescript/explicit-member-accessibility, typescript/explicit-module-boundary-types
	setQuality(quality: QualitySelection | null) {
		this.#engine?.selectQuality(quality)
	}

	// oxlint-disable-next-line typescript/explicit-member-accessibility, typescript/explicit-module-boundary-types
	setSpeed(rate: number) {
		if (this.#engine) {
			this.#engine.playbackRate = rate
		}
	}

	/** Moves to the next faster (1) or slower (-1) of `SPEEDS`, and shows and announces the rate. */
	public stepSpeed(direction: 1 | -1): void {
		if (!this.#engine) {
			return
		}

		const current = this.playbackRate

		const rate =
			(direction === 1
				? SPEEDS.find((speed) => speed > current)
				: SPEEDS.findLast((speed) => speed < current)) ?? current

		this.setSpeed(rate)
		this.#s.revealedRate = rate
		this.#s.speedRevealed = true
		clearTimeout(this.#speedTimer)
		this.#speedTimer = setTimeout(() => {
			this.#s.speedRevealed = false
		}, SPEED_REVEAL_MS)
		this.announce(`Speed ${formatExact(rate, this.locale)}x`)
	}

	/** Has screen readers say `message` when they are done with what they are reading. */
	public announce(message: string): void {
		this.#s.announcement = message
		clearTimeout(this.#announceTimer)
		this.#announceTimer = setTimeout(() => {
			this.#s.announcement = ''
		}, ANNOUNCE_MS)
	}

	/**
	 * Plays at `HOLD_RATE` until `releaseSpeed`. The rate to restore is kept here rather than read
	 * back from the video, whose `ratechange` has already written the held rate into the state.
	 */
	// oxlint-disable-next-line typescript/explicit-member-accessibility, typescript/explicit-module-boundary-types
	holdSpeed() {
		if (this.#s.speedHeld) {
			return
		}

		this.#restoreRate = this.playbackRate
		this.#s.speedHeld = true
		this.#s.heldRate = HOLD_RATE
		this.#s.revealedRate = HOLD_RATE
		// Or a key's reveal still running at the release would go on showing the held rate.
		this.#s.speedRevealed = false
		this.setSpeed(HOLD_RATE)
	}

	/** Changes the rate of the running hold, which a finger sliding sideways does; ignored outside a hold. */
	// oxlint-disable-next-line typescript/explicit-member-accessibility, typescript/explicit-module-boundary-types
	holdRate(rate: number) {
		if (!this.#s.speedHeld || rate === this.#s.heldRate) {
			return
		}

		this.#s.heldRate = rate
		this.#s.revealedRate = rate
		this.setSpeed(rate)
	}

	// oxlint-disable-next-line typescript/explicit-member-accessibility, typescript/explicit-module-boundary-types
	releaseSpeed() {
		if (!this.#s.speedHeld) {
			return
		}

		this.#s.speedHeld = false
		// Also undoes the live-edge monitor, which resets a fast DVR rate to 1 when it catches up.
		this.setSpeed(this.#restoreRate)
	}

	/** `null` turns captions off. */
	// oxlint-disable-next-line typescript/explicit-member-accessibility, typescript/explicit-module-boundary-types
	setTextTrack(id: number | null) {
		this.#lastTextTrack = id ?? this.#lastTextTrack
		this.#captionsWanted = id !== null
		// oxlint-disable-next-line eslint/no-void -- The selector reports a failed load by turning captions off.
		void this.#selectCaptions?.(id === null ? null : (this.#captionTracks[id] ?? null))
	}

	/** Turns captions off, or on with the last track shown, else the first. */
	public toggleCaptions(): void {
		const track = this.textTracks.at(this.#lastTextTrack)

		if (!track) {
			return
		}

		const on = this.activeTextTrack === null

		this.setTextTrack(on ? track.id : null)
		this.announce(on ? `Captions on, ${track.label}` : 'Captions off')
	}

	public placeCaptions(anchor: CaptionAnchor): void {
		this.#s.captionAnchor = anchor
	}

	/** Changes how captions look; remembered across visits. */
	public setCaptionStyle(change: Partial<CaptionStyle>): void {
		const style = { ...this.#s.captionStyle, ...change }
		this.#s.captionStyle = style
		writeCaptionStyle(style)
	}

	// oxlint-disable-next-line typescript/explicit-member-accessibility, typescript/explicit-module-boundary-types
	setAudioLanguage(language: string) {
		this.#engine?.selectAudioLanguage(language)
	}

	/** Does nothing where PiP is unavailable. */
	// oxlint-disable-next-line typescript/explicit-member-accessibility, typescript/explicit-module-boundary-types
	async togglePip() {
		const video = this.#video

		if (!video || !this.pipAvailable) {
			return
		}

		try {
			await (document.pictureInPictureElement === video
				? document.exitPictureInPicture()
				: video.requestPictureInPicture())
		} catch {
			// PiP can be refused (no user gesture, disabled by policy); the state follows its events.
		}
	}

	/** Opens Safari's AirPlay picker; does nothing where AirPlay is unavailable. */
	public showAirplayPicker(): void {
		const video = this.#video

		if (
			!video ||
			!this.airplayAvailable ||
			!('webkitShowPlaybackTargetPicker' in video) ||
			// oxlint-disable-next-line anti-slop/no-runtime-typeof
			typeof video.webkitShowPlaybackTargetPicker !== 'function'
		) {
			return
		}

		// oxlint-disable-next-line typescript/no-unsafe-call
		video.webkitShowPlaybackTargetPicker()
	}

	/** Light the page around the player; remembered across visits. */
	// oxlint-disable-next-line typescript/explicit-member-accessibility, typescript/explicit-module-boundary-types
	setAmbientLight(on: boolean) {
		this.#s.ambientLight = on
		writeAmbient(on)
	}

	/** Seekable VOD only: a live stream or a station has no end to loop at. */
	// oxlint-disable-next-line typescript/explicit-member-accessibility, typescript/explicit-module-boundary-types
	setLoop(loop: boolean) {
		if (!this.#video || this.live || this.station) {
			return
		}

		this.#s.loop = loop
		this.#video.loop = loop
	}

	/** Seeks to the live edge and plays, even from a pause. */
	// oxlint-disable-next-line typescript/explicit-member-accessibility, typescript/explicit-module-boundary-types
	goLive() {
		const video = this.#video

		if (!video || !this.canSeek) {
			return
		}

		const seek = () => {
			this.seekTo(this.#refreshRange().end)
		}

		if (!video.paused) {
			seek()

			return
		}

		// Seek after `play`, which marks a long live pause stale; the seek to the edge clears that.
		video.addEventListener('play', seek, { once: true })
		video.play().catch(() => {
			video.removeEventListener('play', seek)
		})
	}

	/** Toggles fullscreen. */
	// oxlint-disable-next-line typescript/explicit-member-accessibility, typescript/explicit-module-boundary-types
	async toggleFullscreen() {
		const root = this.#root

		if (!root) {
			return
		}

		const video = this.#video

		if (this.#s.inPageFullscreen) {
			this.#setInPageFullscreen(false)

			return
		}

		try {
			if (isFullscreen(root, video)) {
				await exitFullscreen(video)

				return
			}

			const { kind } = fullscreenChoice(video)

			if (kind === 'native') {
				this.nativeFullscreen()
			} else if (kind === 'in-page') {
				this.#setInPageFullscreen(true)
			} else {
				await requestFullscreen(root, video)
			}
		} catch {
			// Fullscreen can be refused (no user gesture, unsupported); the player just stays as is.
		}
	}

	/**
	 * Hands the video to Apple's native fullscreen (iPhone only): the fullscreen button in a Safari tab, or a
	 * settings row in a standalone web app. It fills the screen and hides Safari's toolbar, but replaces the
	 * custom controls.
	 */
	// oxlint-disable-next-line typescript/explicit-member-accessibility, typescript/explicit-module-boundary-types
	nativeFullscreen() {
		const video = this.#video

		if (!canEnterNativeFullscreen(video)) {
			return
		}

		this.#setInPageFullscreen(false)

		try {
			video.webkitEnterFullscreen()
		} catch {
			// Refused without a user gesture: back to in-page, so the viewer isn't dropped out of fullscreen.
			this.#setInPageFullscreen(true)
		}
	}

	/**
	 * Fills the viewport with the player root and keeps its controls (settings row on iPhone in a Safari tab, where the
	 * button gives the native player). Safari's toolbars stay, but segments can be skipped and settings changed.
	 */
	// oxlint-disable-next-line typescript/explicit-member-accessibility
	enterInPageFullscreen(): void {
		this.#setInPageFullscreen(true)
	}

	/** Leaves the in-page fullscreen, if the player is in it; a page about to be replaced calls it first. */
	public exitInPageFullscreen(): void {
		if (this.#s.inPageFullscreen) {
			this.#setInPageFullscreen(false)
		}
	}

	/** Reads what this environment gives; a video reports native support only once it has metadata. */
	#readFullscreenChoice(video: HTMLVideoElement): void {
		const { kind, row } = fullscreenChoice(video)

		this.#s.fullscreenKind = kind
		this.#s.fullscreenRow = row
	}

	/** The in-page fullscreen is the same `fullscreen` state as the real one, so every overlay that adapts to it follows. */
	#setInPageFullscreen(on: boolean): void {
		this.#s.inPageFullscreen = on
		this.#s.fullscreen = on
	}

	/** Pointer activity: the controls show and the hide timer re-arms. */
	// oxlint-disable-next-line typescript/explicit-member-accessibility, typescript/explicit-module-boundary-types
	wake() {
		this.#s.idle = false
		clearTimeout(this.#idleTimer)
		// oxlint-disable-next-line typescript/strict-void-return
		this.#idleTimer = setTimeout(() => (this.#s.idle = true), IDLE_MS)
	}

	/** Hides the controls now and drops the pending hide timer. A paused player keeps them up regardless. */
	// oxlint-disable-next-line typescript/explicit-member-accessibility, typescript/explicit-module-boundary-types
	hideControls() {
		clearTimeout(this.#idleTimer)
		this.#s.idle = true
	}

	/** A touch tap on the picture: shows hidden controls, hides showing ones while playing. */
	// oxlint-disable-next-line typescript/explicit-member-accessibility, typescript/explicit-module-boundary-types
	toggleControls() {
		if (this.controlsHidden || this.paused || this.#s.menuOpen) {
			this.wake()
		} else {
			this.hideControls()
		}
	}

	#resetTracks() {
		this.#s.audioLanguages = []
		this.#s.playbackRate = 1
	}

	#refreshRange(): TimeRange {
		const range = this.#engine?.seekRange() ?? this.seekRange

		if (range.start !== this.seekRange.start || range.end !== this.seekRange.end) {
			this.#s.seekRange = range
		}

		this.#s.liveEdgeSlack = this.#engine?.liveEdgeSlack() ?? 0
		this.#s.liveStale = this.#engine?.liveStale() ?? false

		return range
	}
}

const PLAYER_CONTEXT = Symbol('player')

export function setPlayerContext(state: PlayerState): PlayerState {
	return setContext(PLAYER_CONTEXT, state)
}

export function getPlayerContext(): PlayerState {
	return getContext<PlayerState>(PLAYER_CONTEXT)
}
