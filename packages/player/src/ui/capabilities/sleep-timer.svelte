<!--
  `Player.SleepTimer`: stops the video when the sleep timer (`Player.SettingsSleepTimer`) runs out, with
  the volume fading before a timed stop, and says so for a moment.
-->
<script lang="ts">
	import { untrack } from 'svelte'

	import { getPlayerContext } from '../player.state'
	import { sleepTimer } from '../sleep-timer'
	import { volumeFade } from '../volume-fade'

	/** How long the notice stays. */
	const NOTICE_MS = 5000

	const player = getPlayerContext()

	let stopped = $state(false)

	/* Pauses at once, but a load under way plays the video once more: only a player that has settled is
	   stopped for good. */
	function stop(video: HTMLVideoElement): boolean {
		// Not one without a stream yet, which a pause would send looking for one.
		if (!video.paused) {
			video.pause()
		}

		if (player.settling) {
			return false
		}

		player.stayPaused()

		return true
	}

	function check() {
		sleepTimer.check()
	}

	$effect(() => {
		const { video } = player

		if (video === null) {
			return
		}

		// Stopping reads the player's state, which must not restart the effect.
		const detach = untrack(() =>
			sleepTimer.attach({ fade: volumeFade(video), stop: () => stop(video) }),
		)

		// `timeupdate` keeps coming in a background tab whose timers are throttled, `play` stops a late load.
		video.addEventListener('timeupdate', check)
		video.addEventListener('play', check)

		return () => {
			detach()
			video.removeEventListener('timeupdate', check)
			video.removeEventListener('play', check)
		}
	})

	$effect(() =>
		player.on('ended', () => {
			sleepTimer.videoEnded()
		}),
	)

	// A looping video never ends, so the loop stands aside until "End of video" has stopped it.
	$effect(() => {
		if (player.video !== null) {
			player.video.loop = player.loop && sleepTimer.choice !== 'end'
		}
	})

	// A live stream has no end to stop at, and the row doesn't offer it there.
	$effect(() => {
		if ((player.live || player.station) && sleepTimer.choice === 'end') {
			sleepTimer.set(null)
		}
	})

	$effect(() => {
		let hide: ReturnType<typeof setTimeout> | undefined

		const off = sleepTimer.onStop(() => {
			stopped = true
			clearTimeout(hide)
			hide = setTimeout(() => (stopped = false), NOTICE_MS)
		})

		return () => {
			off()
			clearTimeout(hide)
		}
	})
</script>

<div
	role="status"
	class={[
		'pointer-events-none absolute inset-x-0 z-30 flex justify-center',
		// In-page fullscreen: keep clear of the notch.
		player.inPageFullscreen ? 'top-[max(0.75rem,env(safe-area-inset-top))]' : 'top-3',
	]}
>
	{#if stopped}
		<span
			class="inline-flex h-10 animate-rise-in items-center rounded-full bg-media-tooltip px-4.5 text-body font-medium text-on-media motion-reduce:animate-none"
		>
			Sleep timer ended
		</span>
	{/if}
</div>
