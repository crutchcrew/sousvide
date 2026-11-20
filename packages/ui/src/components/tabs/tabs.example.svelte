<script lang="ts">
	import type { ComponentProps } from 'svelte'

	import Tab from './tab.svelte'
	import Tabs from './tabs.svelte'

	type Props = Pick<ComponentProps<typeof Tabs>, 'variant' | 'size' | 'label'> & {
		labels: string[]
	}

	let { variant = 'underline', size = 'md', label, labels }: Props = $props()

	const id = $props.id()

	let selected = $state(0)
</script>

<div class="w-full max-w-64">
	<Tabs {variant} {size} {label}>
		{#each labels as text, index (text)}
			<Tab
				id={`${id}-tab-${index}`}
				aria-controls={`${id}-panel-${index}`}
				selected={selected === index}
				disabled={index === labels.length - 1}
				onclick={() => (selected = index)}
			>
				{text}
			</Tab>
		{/each}
	</Tabs>
</div>
{#each labels as text, index (text)}
	<div
		role="tabpanel"
		id={`${id}-panel-${index}`}
		aria-labelledby={`${id}-tab-${index}`}
		hidden={selected !== index}
		tabindex="0"
		class="mt-4 text-body text-muted-foreground"
	>
		{text} preview
	</div>
{/each}
