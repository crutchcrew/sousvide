<!--
  Saves a signed-in viewer's position in the video (`PATCH /api/watch/<id>` with `progress`) whenever
  the player offers one, and once more when it goes away. Renders nothing; sits inside the player.
-->
<script lang="ts">
	import { getPlayerContext } from '@sousvide/player'

	import { patchWatch } from './watch-parts'

	let { videoId }: { videoId: string } = $props()

	const player = getPlayerContext()

	$effect(() => {
		const id = videoId
		let disposed = false
		let sending = false
		let lastSent = Number.NEGATIVE_INFINITY
		let pending: number | null = null

		async function drain() {
			if (sending || disposed) {
				return
			}

			sending = true

			try {
				while (pending !== null) {
					if (disposed) {
						break
					}

					const seconds = pending
					pending = null
					// oxlint-disable-next-line eslint/no-await-in-loop
					await patchWatch(id, { progress: seconds })
				}
			} finally {
				sending = false
			}
		}

		/* Within a second of the last send is nothing worth sending (repeated pause and hidden events). Leaving sends now, without waiting for a request in flight. */
		function save(seconds: number, leaving: boolean) {
			if (Math.abs(seconds - lastSent) < 1) {
				return
			}

			lastSent = seconds

			if (leaving) {
				pending = null
				// oxlint-disable-next-line eslint/no-void
				void patchWatch(id, { progress: seconds })
			} else {
				pending = seconds
				// oxlint-disable-next-line eslint/no-void
				void drain()
			}
		}

		const off = player.on('position', ({ seconds, leaving }) => {
			save(seconds, leaving)
		})

		return () => {
			off()
			const seconds = player.position()

			if (seconds !== null) {
				save(seconds, true)
			}

			disposed = true
		}
	})
</script>
