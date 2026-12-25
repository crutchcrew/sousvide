<!-- The translated island. Its three wrappers differ only in where these strings come from. -->
<script lang="ts" module>
	export interface QueueStrings {
		heading: string
		hint: string
		owner: string
		add: string
		remove: string
		count: (count: number) => string
	}
</script>

<script lang="ts">
	import { Button } from '@sousvide/ui/button'

	let { strings }: { strings: QueueStrings } = $props()

	let count = $state(0)
</script>

<section class="flex flex-col items-start gap-3" data-testid="queue">
	<h2 class="text-title">{strings.heading}</h2>
	<p>{strings.hint}</p>
	<p>{strings.owner}</p>
	<p role="status">{strings.count(count)}</p>
	<div class="flex gap-2">
		<Button onclick={() => (count += 1)}>{strings.add}</Button>
		<Button variant="outline" disabled={count === 0} onclick={() => (count -= 1)}>
			{strings.remove}
		</Button>
	</div>
</section>
