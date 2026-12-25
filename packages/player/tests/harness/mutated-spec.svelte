<!-- A player whose spec is one `$state` object that the spec changes in place. -->
<script lang="ts">
	import { fakeBackend } from '../../src/engine/engine-backend-test-harness'
	import { Player, type PlayerSpec } from '../../src/ui'
	import ExposePlayer from './expose-player.svelte'
	import type { MutatedPlayer } from './mutated-spec'

	let { expose }: { expose: (mutated: MutatedPlayer) => void } = $props()

	const spec = $state<PlayerSpec>({ videoId: 'videoAAAAAA', type: 'video', title: 'A', poster: '' })

	function change(videoId: string, title: string) {
		spec.videoId = videoId
		spec.title = title
	}
</script>

<Player {spec} backend={fakeBackend()}>
	<Player.Video />
	<ExposePlayer expose={(player) => expose({ player, change })} />
</Player>
