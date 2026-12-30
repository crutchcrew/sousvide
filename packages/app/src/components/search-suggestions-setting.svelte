<!--
  The "Search suggestions" checkbox. The change applies at once: a visitor's is kept in this browser,
  a signed-in user's on the account too.
-->
<script lang="ts">
	import { Checkbox } from '@sousvide/ui/checkbox'
	import { onMount } from 'svelte'

	import { writeSuggestionsCookie } from '#/lib/search-suggestions'

	import { chooseSuggestions, suggestionsEnabled } from './search-suggestions.client'

	interface Props {
		enabled: boolean
		authenticated?: boolean
		class?: string
	}

	const props: Props = $props()

	/* The page is server-rendered with this; the checkbox owns it from here on. */
	// svelte-ignore state_referenced_locally
	let enabled = $state(props.enabled)

	/* Until script runs a choice is not saved, so it can't be made. */
	let mounted = $state(false)

	/* Dims the disabled checkbox only after a second: at once would flicker on every load. */
	const waiting = $derived(
		mounted
			? undefined
			: '**:transition-opacity **:delay-1000 **:duration-fade **:starting:opacity-100',
	)

	let saving = $state(false)

	let message = $state('')

	let failed = $state(false)

	const id = $props.id()

	function followPage() {
		enabled = suggestionsEnabled()
	}

	/* The page can differ from what it was rendered with: the choice was still being saved, or is made in another tab. */
	onMount(() => {
		const observer = new MutationObserver(followPage)

		followPage()
		mounted = true
		observer.observe(document.documentElement, { attributeFilter: ['data-search-suggestions'] })

		return () => {
			observer.disconnect()
		}
	})

	async function save() {
		chooseSuggestions(enabled)
		writeSuggestionsCookie(enabled)

		if (props.authenticated !== true) {
			return
		}

		saving = true
		failed = false
		message = 'Saving…'

		try {
			const response = await fetch('/api/account/preferences', {
				method: 'PATCH',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ searchSuggestions: enabled }),
			})

			if (!response.ok) {
				throw new Error('Could not save your changes')
			}

			message = 'Changes saved.'
		} catch {
			failed = true
			message = 'Could not save your changes'
		} finally {
			saving = false
		}
	}
</script>

<div class={['flex flex-col gap-1', waiting, props.class]}>
	<Checkbox
		class="min-h-6.25"
		aria-describedby="{id}-note"
		bind:checked={enabled}
		disabled={!mounted || saving}
		autocomplete="off"
		onchange={save}
	>
		Search suggestions
	</Checkbox>
	<p id="{id}-note" class="text-caption leading-[1.4] text-muted-foreground">
		While you type in a search field, this server sends the unfinished query to YouTube.
	</p>
</div>
{#if props.authenticated}
	<p
		role="status"
		aria-live="polite"
		class="text-body empty:sr-only data-failed:text-destructive"
		data-failed={failed || undefined}
	>
		{message}
	</p>
{/if}
