<!-- Strings from Paraglide's compiled messages, imported by the island. -->
<script lang="ts">
	import * as m from '#/lib/paraglide/messages'
	import type { Locale } from '#/lib/paraglide/runtime'

	import QueuePanel from './queue-panel.svelte'

	/** Without `locale`, the browser works the language out for itself, as Paraglide does by default. */
	let { name, locale }: { name: string; locale?: Locale } = $props()

	let options = $derived(locale === undefined ? {} : { locale })
</script>

<QueuePanel
	strings={{
		heading: m.queue_heading({}, options),
		hint: m.queue_hint({}, options),
		owner: m.queue_owner({ name }, options),
		add: m.queue_add({}, options),
		remove: m.queue_remove({}, options),
		count: (count) =>
			m.queue_count({ count, shown: new Intl.NumberFormat(locale).format(count) }, options),
	}}
/>
