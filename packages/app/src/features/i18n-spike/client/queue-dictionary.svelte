<!-- The fallback: one language's ICU text as props, formatted in the island by intl-messageformat. -->
<script lang="ts">
	import type { Dictionary } from '../shared/dictionary-types'
	import QueuePanel from './queue-panel.svelte'
	import { translate } from './translate'

	let {
		name,
		locale,
		dictionary,
	}: {
		name: string
		locale: string
		dictionary: Omit<Dictionary, 'spike_page_title' | 'spike_page_intro'>
	} = $props()

	let catalog = $derived({ locale, dictionary })
</script>

<QueuePanel
	strings={{
		heading: translate(catalog, 'queue_heading', {}),
		hint: translate(catalog, 'queue_hint', {}),
		owner: translate(catalog, 'queue_owner', { name }),
		add: translate(catalog, 'queue_add', {}),
		remove: translate(catalog, 'queue_remove', {}),
		count: (count) =>
			translate(catalog, 'queue_count', {
				count,
				shown: new Intl.NumberFormat(locale).format(count),
			}),
	}}
/>
