<!-- The real player and engine, playing the local synthetic media instead of what the server resolves. -->
<script lang="ts">
	import { Player } from '@sousvide/player'

	import { fixtureBackend } from './backend'
</script>

<Player
	videoId="fixture0001"
	title="Fixture"
	poster="/favicon.svg"
	backend={fixtureBackend}
	localPosition={false}
>
	<Player.Video />
	<Player.Loading />
	<Player.Error />
	<Player.Controls>
		<Player.PlayButton />
		<Player.Volume />
		<Player.Time />
		<Player.Spacer />
		<Player.ProgressBar />
	</Player.Controls>
	<Player.MediaSession />
</Player>
