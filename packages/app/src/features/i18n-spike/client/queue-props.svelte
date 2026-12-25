<!-- Strings resolved on the server and passed as props: the island ships no messages. -->
<script lang="ts">
	import { formatCount, type CountForms } from '../plural'
	import QueuePanel, { type QueueStrings } from './queue-panel.svelte'

	let {
		locale,
		strings,
	}: { locale: string; strings: Omit<QueueStrings, 'count'> & { count: CountForms } } = $props()
</script>

<QueuePanel strings={{ ...strings, count: (count) => formatCount(locale, strings.count, count) }} />
