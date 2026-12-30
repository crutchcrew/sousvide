<!--
  The watch page's player: the package's parts with the app's backend, and the app's features in it
  (history, saved position, SponsorBlock, chapters, comment timestamps, the chat replay's clock, the Autoplay switch and the keyboard shortcuts).
-->
<script lang="ts">
	import { KeyboardIcon } from '@lucide/svelte'
	import { Player, PLAYER_SHORTCUTS, type PlayerSpec, type Shortcut } from '@sousvide/player'
	import type { Chapter } from '@sousvide/player/chapters'
	import type { DiagnosticsListener } from '@sousvide/player/engine/diagnostics'
	import type { TranscriptCue, TranscriptTrack } from '@sousvide/player/transcript'
	import { tick, untrack } from 'svelte'

	import { markUnrecorded, onPrivateSession } from '#/lib/private-session'
	import { savePreferences } from '#/lib/save-preferences'
	import type { SponsorBlockPreferences, SponsorBlockSegment } from '#/lib/sponsorblock'
	import { fetchTranscript } from '#/lib/transcript'

	import { takeAdvance } from './advance'
	import AutoplayButton from './autoplay-button.svelte'
	import { AppPlayerBackend, type AppPlayerBackendOptions } from './backend'
	import Playhead from './playhead.svelte'
	import RouterSwap from './router-swap.svelte'
	import SavedPosition from './saved-position.svelte'
	import SeekRequests from './seek-requests.svelte'
	import ShortcutsDialog from './shortcuts-dialog.svelte'
	import SponsorBlock from './sponsorblock.svelte'
	import WatchHistory from './watch-history.svelte'

	interface Props {
		/** The video to play; another one loads in place. */
		spec: PlayerSpec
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
		/** Seconds the left/right arrow keys skip. */
		seekStep?: number
		/** Whether letter, digit and punctuation keys control the player. */
		keyboardShortcuts?: boolean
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
		/** The page's language, for the numbers and names the player shows. */
		locale: string
		/** Public mode, anonymous: the signed ticket `/player/*` requires. */
		ticket?: string | null
		chapters?: readonly Chapter[]
		class?: string
	}

	let {
		spec,
		ambient = true,
		recordHistory = false,
		isAuthenticated = false,
		savePosition = true,
		seekStep = 10,
		keyboardShortcuts = true,
		autoplay = false,
		quality = 'auto',
		cellularQuality = 'auto',
		minimumQuality = '144p',
		playbackDiagnostics = false,
		sponsorblock = null,
		segmentsOnHover = false,
		locale,
		ticket = null,
		chapters = [],
		class: className,
	}: Props = $props()

	const videoId = $derived(spec.videoId)

	const live = $derived(spec.type === 'livestream' || spec.type === 'station')

	// Taking the mark clears it, so this reruns for another video only, not for another spec of the same one.
	const autoplayed = $derived(takeAdvance(videoId))

	const playing = $derived<PlayerSpec>({
		...spec,
		captions: live ? [] : (spec.captions ?? []),
		autoplayed,
	})

	// Never for live: its segments would be for another time.
	const sponsorblockChoices = $derived(live ? null : sponsorblock)

	// The segments arrive with the video's first playback; `late` when the lookup missed the server's time budget.
	const NO_SEGMENTS = { segments: [], late: false }

	let sponsorblockSegments = $state.raw<{ segments: SponsorBlockSegment[]; late: boolean }>(
		NO_SEGMENTS,
	)

	/*
	 * The videos that played in a private session, also after it ends: a position or a watch recorded
	 * then would still tell of the private part. By id, as the last video's position is saved while the
	 * next one takes its place. Opened again, a video starts in the tab's mode.
	 */
	const watchedPrivately = new Set<string>()

	// Before the player's own effect, which starts the new video.
	$effect.pre(() => {
		const id = videoId

		watchedPrivately.delete(id)

		let unmark: (() => void) | undefined

		const stop = onPrivateSession((active) => {
			if (active) {
				watchedPrivately.add(id)
				unmark = markUnrecorded(id)
			}
		})

		return () => {
			stop()
			unmark?.()
		}
	})

	/* Asked as the player offers a watch or a position. One offered before the session still goes out. */
	function records(id: string): boolean {
		return !watchedPrivately.has(id)
	}

	function backendOptions(): AppPlayerBackendOptions {
		return {
			ticket,
			...(sponsorblockChoices !== null && {
				onSegments: (segments, late) => {
					sponsorblockSegments = { segments, late }
				},
			}),
		}
	}

	// One backend for the player's lifetime.
	const backend = new AppPlayerBackend(backendOptions())

	// Before the player's own effect, which loads the new video with this ticket.
	$effect.pre(() => {
		// oxlint-disable-next-line eslint/no-unused-expressions -- Read to rerun the effect for a new video.
		videoId

		untrack(() => {
			sponsorblockSegments = NO_SEGMENTS
			backend.follow(backendOptions())
		})
	})

	async function loadCues(id: string, track: TranscriptTrack): Promise<TranscriptCue[]> {
		const { cues } = await fetchTranscript(id, track)

		return cues
	}

	async function loadDiagnostics(): Promise<DiagnosticsListener> {
		const { DiagnosticsUpload } = await import('./diagnostics-upload')

		return (context) => new DiagnosticsUpload(context)
	}

	let shortcutsDialog: { show: () => void } | null = $state(null)

	/* Focuses the header's search, which on a narrow page is folded behind its button. */
	function focusSearch() {
		const input = document.querySelector<HTMLElement>('#header-search input')

		if (input?.checkVisibility() === true) {
			input.focus()
		} else {
			document.querySelector<HTMLElement>('[data-search-toggle]')?.click()
		}
	}

	const shortcuts: readonly Shortcut[] = [
		...PLAYER_SHORTCUTS,
		{
			group: 'Page',
			label: 'Search',
			keys: ['/'],
			anytime: true,
			/* Fullscreen and the focus view (watch-focus.astro) hide the header. */
			when: (player) =>
				!player.fullscreen && document.querySelector('[data-watch-focus=on]') === null,
			run: focusSearch,
		},
		{
			group: 'Page',
			label: 'Show the keyboard shortcuts',
			keys: ['?'],
			anytime: true,
			run: () => shortcutsDialog?.show(),
		},
	]

	/* Once the menu has closed and given focus back to its button, where closing the dialog returns it. */
	async function showShortcuts() {
		await tick()
		shortcutsDialog?.show()
	}

	async function saveAutoplay(on: boolean): Promise<void> {
		await savePreferences({ autoplay: on })
	}
</script>

<Player
	spec={playing}
	{backend}
	localPosition={(id) => !isAuthenticated && savePosition && records(id)}
	{seekStep}
	{quality}
	{cellularQuality}
	{minimumQuality}
	diagnostics={playbackDiagnostics ? loadDiagnostics : undefined}
	{loadCues}
	{locale}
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

	{#if recordHistory}<WatchHistory {records} />{/if}

	{#if isAuthenticated && savePosition && !live}<SavedPosition {records} />{/if}

	<SeekRequests />
	<Playhead />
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
			<Player.SettingsSleepTimer />
			<Player.SettingsFullscreen />
			<Player.SettingsItem onselect={() => void showShortcuts()}>
				<KeyboardIcon class="size-[18px] text-muted-foreground" />Keyboard shortcuts
			</Player.SettingsItem>
		</Player.Settings>
		<Player.PipButton />
		<Player.AirplayButton />
		<Player.FullscreenButton />
		<!-- Last, so the seek slider comes after the buttons in the tab order. -->
		<Player.ProgressBar {segmentsOnHover}>
			<Player.ProgressBarHeatmap />
			<Player.ProgressBarPreview />
		</Player.ProgressBar>
	</Player.Controls>

	<Player.Keyboard {shortcuts} characterKeys={keyboardShortcuts} />
	<Player.MediaSession />
	<Player.SleepTimer />
	<Player.HoldSpeed />
	<Player.SwipeDown />
	<Player.TapSeek />
	<Player.ScrollLock />
</Player>

<!-- Outside the player, whose gestures would act on touches in the dialog. -->
<ShortcutsDialog bind:this={shortcutsDialog} {shortcuts} characterKeys={keyboardShortcuts} />
