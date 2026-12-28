<!-- A labelled group of preference checkboxes in Settings → Recommendations: it saves `patch` when one changes and says how that went. -->
<script lang="ts">
	import type { Snippet } from 'svelte'

	import { savePreferences } from '#/lib/save-preferences'

	let {
		patch,
		'aria-label': label,
		'aria-labelledby': labelledby,
		class: className,
		children,
	}: {
		patch: () => Parameters<typeof savePreferences>[0]
		'aria-label'?: string
		'aria-labelledby'?: string
		class: string
		children: Snippet<[boolean, () => Promise<void>]>
	} = $props()

	let saving = $state(false)

	let message = $state('')

	let failed = $state(false)

	async function save() {
		saving = true
		failed = false
		message = 'Saving…'

		try {
			await savePreferences(patch())

			message = 'Changes saved.'
		} catch (error) {
			failed = true
			message = error instanceof Error ? error.message : 'Could not save your changes'
		} finally {
			saving = false
		}
	}
</script>

<div role="group" aria-label={label} aria-labelledby={labelledby} class={className}>
	{@render children(saving, save)}
</div>
<p
	role="status"
	aria-live="polite"
	class="text-body empty:sr-only data-failed:text-destructive"
	data-failed={failed || undefined}
>
	{message}
</p>
