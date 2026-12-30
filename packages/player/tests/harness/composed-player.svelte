<!-- A player put together from a few parts, which the specs switch on and off. -->
<script lang="ts">
	import type { PlayerBackend } from '../../src/backend'
	import type { TranscriptCue } from '../../src/transcript'
	import { Player } from '../../src/ui'
	import type { Parts, SetParts } from './composed-parts'
	import ExposePlayer from './expose-player.svelte'

	let {
		backend,
		expose,
		loadCues = async () => [],
	}: {
		backend: PlayerBackend
		expose: (set: SetParts) => void
		loadCues?: () => Promise<TranscriptCue[]>
	} = $props()

	let shown = $state.raw<Parts>({
		spec: {
			videoId: 'dQw4w9WgXcQ',
			type: 'video',
			title: 'A video',
			poster: '',
			captions: ['English', 'German'].map((name) => ({ languageCode: name, name, kind: '' })),
		},
		controls: false,
		keyboard: true,
		segments: [],
	})

	// The spec takes the setter once, at mount.
	// svelte-ignore state_referenced_locally
	expose((next) => {
		shown = { ...shown, ...next }
	})
</script>

<Player spec={shown.spec} {backend} {loadCues}>
	<Player.Video />
	<Player.SpeedIndicator />
	{#if shown.autoSkip}<Player.Skip start={10} end={20} mode="auto" />{/if}
	{#if shown.promptSkip}<Player.Skip start={10} end={40} mode="prompt" />{/if}
	{#if shown.longAutoSkip}<Player.Skip start={10} end={30} mode="auto" />{/if}
	{#if shown.touchingAutoSkip}<Player.Skip start={20} end={30} mode="auto" />{/if}
	{#each shown.segments as segment, index (index)}
		<Player.ProgressBarSegment {...segment} />
	{/each}
	{#if shown.controls}
		<Player.Controls>
			<Player.PlayButton />
			<Player.ProgressBar>
				<Player.ProgressBarHeatmap />
				{#if shown.preview}<Player.ProgressBarPreview />{/if}
			</Player.ProgressBar>
		</Player.Controls>
	{/if}
	{#if shown.expose}<ExposePlayer expose={shown.expose} />{/if}
	{#if shown.sleepTimer}<Player.SleepTimer />{/if}
	{#if shown.tapSeek}<Player.TapSeek />{/if}
	{#if shown.keyboard}<Player.Keyboard />{/if}
</Player>
