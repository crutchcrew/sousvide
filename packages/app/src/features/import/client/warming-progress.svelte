<script lang="ts">
	import { formatExact } from '@sousvide/ui/format'
	import { Progress } from '@sousvide/ui/progress'

	import type { ImportProgress } from '#/lib/imports'

	interface Props {
		progress: ImportProgress | null
		/** The page's language, for the numbers. */
		locale: string
		class?: string
	}

	let { progress, locale, class: className }: Props = $props()

	const fraction = $derived(
		progress?.phase === 'channels' && progress.total > 0 ? progress.done / progress.total : null,
	)

	const label = $derived(
		progress?.phase === 'channels' && progress.total > 0
			? `Fetching channels: ${formatExact(progress.done, locale)} of ${formatExact(progress.total, locale)}`
			: 'Preparing your feed…',
	)
</script>

<!-- The default width gives way to a caller's own, such as `max-w-none`. -->
<Progress class={className ?? 'max-w-sm'} {label} {locale} value={fraction} />
