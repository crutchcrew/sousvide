<script lang="ts">
	import { Progress } from '@sousvide/ui/progress'

	import type { ImportProgress } from '#/lib/imports'

	interface Props {
		progress: ImportProgress | null
		class?: string
	}

	let { progress, class: className }: Props = $props()

	const fraction = $derived(
		progress?.phase === 'channels' && progress.total > 0 ? progress.done / progress.total : null,
	)

	const label = $derived(
		progress?.phase === 'channels' && progress.total > 0
			? `Fetching channels: ${progress.done} of ${progress.total}`
			: 'Preparing your feed…',
	)
</script>

<!-- The default width gives way to a caller's own, such as `max-w-none`. -->
<Progress class={className ?? 'max-w-sm'} {label} value={fraction} />
