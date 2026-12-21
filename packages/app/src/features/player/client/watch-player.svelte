<!--
  The watch page's player: the package's parts with the app's backend, and the app's features in it
  (history, saved position, SponsorBlock, chapters, comment timestamps and the Autoplay switch).
-->
<script lang="ts">
	import { Player } from '@sousvide/player'
	import type { Chapter } from '@sousvide/player/chapters'
	import type { DiagnosticsListener } from '@sousvide/player/engine/diagnostics'
	import type { TranscriptCue, TranscriptTrack } from '@sousvide/player/transcript'

	import type { SponsorBlockPreferences, SponsorBlockSegment } from '#/lib/sponsorblock'
	import { fetchTranscript } from '#/lib/transcript'
	import type { VideoType } from '#/lib/video-type'

	import type { WatchVideo } from '../api'
	import { takeAdvance } from './advance'
	import AutoplayButton from './autoplay-button.svelte'
	import { AppPlayerBackend } from './backend'
	import RouterSwap from './router-swap.svelte'
	import SavedPosition from './saved-position.svelte'
	import SeekRequests from './seek-requests.svelte'
	import SponsorBlock from './sponsorblock.svelte'
	import WatchHistory from './watch-history.svelte'

	interface Props {
		videoId: string
		type: VideoType
		title: string
		poster: string
		/** Light the page around the player with color sampled from the video. */
		ambient?: boolean
		/**
		 * When true, sends `PATCH /api/watch/<videoId>` with `played` once when the video first starts
		 * playing. False for a signed-out viewer, who would only get a 401.
		 */
		recordHistory?: boolean
		/** Account users persist to the server; guests keep browser positions. */
		isAuthenticated?: boolean
		savePosition?: boolean
		progress?: number | null
		/** Seconds the left/right arrow keys skip. */
		seekStep?: number
		/** The saved autoplay preference of a signed-in viewer; guests keep theirs in the browser. */
		autoplay?: boolean
		quality?: string
		cellularQuality?: string
		minimumQuality?: string
		playbackDiagnostics?: boolean
		/** What to draw and prompt for per SponsorBlock category; null turns SponsorBlock off (instance or viewer). */
		sponsorblock?: SponsorBlockPreferences | null
		/** Keep SponsorBlock segments off the seek bar until it is hovered, focused or dragged. */
		segmentsOnHover?: boolean
		/** Public mode, anonymous: the signed ticket `/player/*` requires. */
		ticket?: string | null
		chapters?: readonly Chapter[]
		/** The frames the seek bar previews, from the watch document. */
		storyboard?: WatchVideo['storyboard']
		/** The video's caption tracks, from the watch document. */
		captions?: WatchVideo['captions']
		class?: string
	}

	let {
		videoId,
		type,
		title,
		poster,
		ambient = true,
		recordHistory = false,
		isAuthenticated = false,
		savePosition = true,
		progress = null,
		seekStep = 10,
		autoplay = false,
		quality = 'auto',
		cellularQuality = 'auto',
		minimumQuality = '144p',
		playbackDiagnostics = false,
		sponsorblock = null,
		segmentsOnHover = false,
		ticket = null,
		chapters = [],
		storyboard = null,
		captions = [],
		class: className,
	}: Props = $props()

	const live = $derived(type === 'livestream' || type === 'station')

	// Never for live: its segments would be for another time.
	const sponsorblockChoices = $derived(live ? null : sponsorblock)

	// The segments arrive with the video's first playback; `late` when the lookup missed the server's time budget.
	let sponsorblockSegments = $state.raw<{ segments: SponsorBlockSegment[]; late: boolean }>({
		segments: [],
		late: false,
	})

	// The backend is fixed for the player's lifetime.
	// svelte-ignore state_referenced_locally
	const backend = new AppPlayerBackend({
		ticket,
		...(sponsorblockChoices !== null && {
			onSegments: (segments, late) => {
				sponsorblockSegments = { segments, late }
			},
		}),
	})

	// svelte-ignore state_referenced_locally
	const autoplayed = takeAdvance(videoId)

	/* The `t` query parameter: seconds, or nothing when it is missing or not a number. */
	function startTime(): number | undefined {
		const value = new URLSearchParams(location.search).get('t')

		if (value === null || value.trim() === '') {
			return
		}

		const seconds = Number(value)

		return Number.isFinite(seconds) ? seconds : undefined
	}

	async function loadCues(track: TranscriptTrack): Promise<TranscriptCue[]> {
		const { cues } = await fetchTranscript(videoId, track)

		return cues
	}

	async function loadDiagnostics(): Promise<DiagnosticsListener> {
		const { DiagnosticsUpload } = await import('./diagnostics-upload')

		return (context) => new DiagnosticsUpload(context)
	}

	async function saveAutoplay(on: boolean): Promise<void> {
		const response = await fetch('/api/account/preferences', {
			method: 'PATCH',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ autoplay: on }),
		})

		if (!response.ok) {
			throw new Error(`Could not save autoplay (${response.status})`)
		}
	}
</script>

<Player
	{videoId}
	{title}
	{poster}
	{backend}
	live={type === 'livestream'}
	station={type === 'station'}
	localPosition={!isAuthenticated && savePosition}
	resumePosition={savePosition && progress !== null ? { videoId, seconds: progress } : null}
	startTime={startTime()}
	{autoplayed}
	{seekStep}
	{quality}
	{cellularQuality}
	{minimumQuality}
	diagnostics={playbackDiagnostics ? loadDiagnostics : undefined}
	captions={live ? [] : captions}
	{loadCues}
	class={className}
>
	{#if ambient}
		<!-- The focus view (watch-focus.astro) blacks out the page around the player, glow included. -->
		<Player.Ambient class="[[data-watch-focus=on]_&]:invisible" />
	{/if}
	<Player.Video />
	<Player.Captions />
	<Player.SeekIndicator />
	<Player.PlayPauseIndicator />
	<Player.SpeedIndicator />

	{#each chapters as chapter, index (index)}
		<Player.ProgressBarSegment
			start={chapter.start}
			end={chapters[index + 1]?.start ?? Number.POSITIVE_INFINITY}
			label={chapter.title}
		/>
	{/each}

	{#if sponsorblockChoices}
		<SponsorBlock
			{videoId}
			segments={sponsorblockSegments.segments}
			late={sponsorblockSegments.late}
			choices={sponsorblockChoices}
		/>
	{/if}

	{#if recordHistory}<WatchHistory />{/if}

	{#if isAuthenticated && savePosition && !live}<SavedPosition {videoId} />{/if}

	<SeekRequests />
	<RouterSwap />

	<Player.Loading />
	<Player.Error />

	<Player.Controls>
		<Player.PlayButton />
		<Player.Volume />
		<Player.LiveButton />
		<Player.Time />
		<Player.Spacer />
		<AutoplayButton {autoplay} save={isAuthenticated ? saveAutoplay : undefined} />
		<Player.Settings>
			<Player.SettingsQuality />
			<Player.SettingsSpeed />
			<Player.SettingsSeparator />
			<Player.SettingsStream />
			<Player.SettingsCaptions />
			<Player.SettingsAudio />
			{#if ambient}<Player.SettingsAmbient />{/if}
			<Player.SettingsLoop />
			<Player.SettingsFullscreen />
		</Player.Settings>
		<Player.PipButton />
		<Player.AirplayButton />
		<Player.FullscreenButton />
		<!-- Last, so the seek slider comes after the buttons in the tab order. -->
		<Player.ProgressBar {segmentsOnHover}>
			<Player.ProgressBarPreview {storyboard} />
		</Player.ProgressBar>
	</Player.Controls>

	<Player.Keyboard />
	<Player.MediaSession />
	<Player.HoldSpeed />
	<Player.SwipeDown />
	<Player.TapSeek />
	<Player.ScrollLock />
</Player>
