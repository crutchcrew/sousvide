<script lang="ts">
	import { LoaderCircleIcon } from '@lucide/svelte'
	import { Button } from '@sousvide/ui/button'

	import { announceSubscription } from '#/lib/list-changes'

	let {
		channelId,
		initialSubscribed,
		isAuthenticated,
		signInHref = '/signin',
		class: className,
	}: {
		channelId: string
		initialSubscribed: boolean
		isAuthenticated: boolean
		/** Where signed-out visitors go, normally the sign-in page returning to this one. */
		signInHref?: string
		class?: string
	} = $props()

	// svelte-ignore state_referenced_locally
	let subscribed = $state(initialSubscribed)

	let pending = $state(false)

	async function toggle() {
		if (pending) {
			return
		}

		pending = true
		const nextSubscribed = !subscribed

		try {
			const response = await fetch(`/api/subscriptions/${channelId}`, {
				method: nextSubscribed ? 'PUT' : 'DELETE',
			})

			if (response.ok) {
				subscribed = nextSubscribed
				announceSubscription({ channelId, subscribed })
			}
		} finally {
			pending = false
		}
	}
</script>

{#if !isAuthenticated}
	<Button href={signInHref} class={className}>Subscribe</Button>
{:else}
	<Button
		variant={subscribed ? 'secondary' : 'primary'}
		onclick={toggle}
		disabled={pending}
		aria-pressed={subscribed}
		class={className}
	>
		{#if pending}<LoaderCircleIcon class="size-4.5 animate-spin" aria-hidden="true" />{/if}
		{subscribed ? 'Subscribed' : 'Subscribe'}
	</Button>
{/if}
