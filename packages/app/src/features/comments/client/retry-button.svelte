<script lang="ts">
	import { Button } from '@sousvide/ui/button'
	import { untrack } from 'svelte'

	import { startCountdown } from './retry-countdown'

	interface Props {
		/** Seconds the server asked to wait; null enables the button at once. */
		wait: number | null
		onretry: () => void
	}

	const { wait, onretry }: Props = $props()

	let secondsLeft = $state(untrack(() => wait ?? 0))

	// Announced only when a real wait ends, never for a button that was enabled from the start.
	let announce = $state(false)

	// The button remounts for every new rate limit, so the countdown starts once per mount.
	$effect(() => {
		let previous = untrack(() => wait ?? 0)

		return startCountdown(wait, (left) => {
			announce = previous > 0 && left === 0
			previous = left
			secondsLeft = left
		})
	})
</script>

<Button variant="secondary" disabled={secondsLeft > 0} onclick={onretry}>
	{secondsLeft > 0 ? `Try again in ${secondsLeft} s` : 'Try again'}
</Button>
<!-- The countdown is not read out each second; only the moment the button works again is. -->
<span role="status" class="sr-only">{announce ? 'You can try again now' : ''}</span>
