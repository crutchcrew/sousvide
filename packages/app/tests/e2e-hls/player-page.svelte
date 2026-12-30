<!-- The player with the parts the HLS specs drive, as the watch page composes them. -->
<script lang="ts">
	import { Player } from '@sousvide/player'
	import type { PlayerBackend } from '@sousvide/player/backend'

	let { backend, live }: { backend: PlayerBackend; live: boolean } = $props()
</script>

<Player
	spec={{
		videoId: 'abcdefghijk',
		type: live ? 'livestream' : 'video',
		title: 'Synthetic HLS',
		poster: '',
	}}
	{backend}
>
	<Player.Video />
	<Player.Loading />
	<Player.Error />
	<Player.Controls>
		<Player.PlayButton />
		<Player.LiveButton />
		<Player.ProgressBar />
		<Player.Settings>
			<Player.SettingsQuality />
		</Player.Settings>
	</Player.Controls>
	<Player.Keyboard />
</Player>
