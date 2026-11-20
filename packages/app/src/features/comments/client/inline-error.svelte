<script lang="ts">
	import RetryButton from './retry-button.svelte'

	interface Props {
		message: string
		wait: number | null
		onretry: () => void
	}

	const { message, wait, onretry }: Props = $props()
</script>

<div role="alert" class="mt-5 flex flex-wrap items-center gap-3 text-body text-muted-foreground">
	<span>{message}</span>
	<RetryButton {wait} {onretry} />
</div>
