<!-- A player put together from a few parts, which the specs switch on and off. -->
<script lang="ts">
	import type { PlayerBackend } from '../../src/backend'
	import { Player } from '../../src/ui'
	import type { Parts, SetParts } from './composed-parts'

	let { backend, expose }: { backend: PlayerBackend; expose: (set: SetParts) => void } = $props()

	let shown = $state<Parts>({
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

<Player videoId="dQw4w9WgXcQ" title="A video" poster="" {backend}>
	<Player.Video />
	{#if shown.autoSkip}<Player.Skip start={10} end={20} mode="auto" />{/if}
	{#if shown.longAutoSkip}<Player.Skip start={10} end={30} mode="auto" />{/if}
	{#if shown.touchingAutoSkip}<Player.Skip start={20} end={30} mode="auto" />{/if}
	{#each shown.segments as segment, index (index)}
		<Player.ProgressBarSegment {...segment} />
	{/each}
	{#if shown.controls}
		<Player.Controls>
			<Player.PlayButton />
			<Player.ProgressBar />
		</Player.Controls>
	{/if}
	{#if shown.tapSeek}<Player.TapSeek />{/if}
	{#if shown.keyboard}<Player.Keyboard />{/if}
</Player>
