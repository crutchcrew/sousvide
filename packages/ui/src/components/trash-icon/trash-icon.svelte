<script lang="ts">
	import { Icon } from '@lucide/svelte'
	import type { ComponentProps } from 'svelte'

	/* The boards draw the plain trash can without the inner lines. */
	const node: ComponentProps<typeof Icon>['iconNode'] = [
		['path', { d: 'M3 6h18' }],
		['path', { d: 'M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6' }],
		['path', { d: 'M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2' }],
	]

	let props: Omit<ComponentProps<typeof Icon>, 'iconNode'> = $props()
</script>

<Icon iconNode={node} {...props} />
