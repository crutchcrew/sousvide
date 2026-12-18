<script lang="ts">
	import { PlayIcon } from '@lucide/svelte'
	import { playerInvariant } from '@sousvide/player/errors'
	import { onMount } from 'svelte'

	import { readAutoplay, writeAutoplay } from './autoplay'

	/*
	 * A signed-in viewer's switch follows the saved preference; a guest's lives in the browser.
	 * Either way it is mirrored to storage and announced so the queue panel follows live.
	 */
	let {
		autoplay,
		save,
	}: {
		/** The saved preference, used as the initial state of a signed-in viewer. */
		autoplay: boolean
		/** Saves the switch to a signed-in viewer's account; a guest has none. */
		save?: ((autoplay: boolean) => Promise<void>) | undefined
	} = $props()

	// The prop is only the initial value; the switch owns the state afterwards.
	// svelte-ignore state_referenced_locally
	let on = $state(save !== undefined && autoplay)

	onMount(() => {
		if (!save) {
			on = readAutoplay()
		}
	})

	async function persist(next: boolean) {
		if (!save) {
			return
		}

		try {
			await save(next)
		} catch (error) {
			playerInvariant.warn('[player]', 'could not save autoplay', error)
			on = !next
			writeAutoplay(on)
		}
	}

	function toggle() {
		on = !on
		writeAutoplay(on)
		persist(on)
	}
</script>

<button
	type="button"
	aria-label="Autoplay"
	aria-pressed={on}
	title={on ? 'Autoplay is on' : 'Autoplay is off'}
	onclick={toggle}
	class="group/autoplay relative inline-flex h-9 items-center justify-center rounded-full px-2 outline-none hover:bg-on-media/15 focus-visible:ring-2 focus-visible:ring-on-media pointer-coarse:before:absolute pointer-coarse:before:-inset-1"
>
	<span
		class="relative block h-3.5 w-7 rounded-full bg-on-media/40 transition-colors duration-normal group-aria-pressed/autoplay:bg-on-media motion-reduce:transition-none"
	>
		<span
			class="absolute top-1/2 left-0 flex size-4 -translate-y-1/2 items-center justify-center rounded-full bg-on-media text-scrim shadow-media-knob transition-transform duration-normal group-aria-pressed/autoplay:translate-x-3.5 motion-reduce:transition-none"
		>
			<PlayIcon class="size-2.5 fill-current" />
		</span>
	</span>
</button>
