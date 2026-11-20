<script lang="ts">
	import { ClockIcon, MessageSquareIcon, MessageSquareOffIcon, WifiOffIcon } from '@lucide/svelte'
	import { EmptyState } from '@sousvide/ui/empty-state'

	import RetryButton from './retry-button.svelte'

	interface Props {
		status: 'empty' | 'disabled' | 'error' | 'busy'
		wait: number | null
		onretry: () => void
	}

	const { status, wait, onretry }: Props = $props()
</script>

{#snippet retry()}
	<RetryButton {wait} {onretry} />
{/snippet}

{#snippet emptyIcon()}
	<MessageSquareIcon />
{/snippet}

{#snippet disabledIcon()}
	<MessageSquareOffIcon />
{/snippet}

{#snippet errorIcon()}
	<WifiOffIcon />
{/snippet}

{#snippet busyIcon()}
	<ClockIcon />
{/snippet}

{#if status === 'empty'}
	<EmptyState level={2} title="No comments yet" icon={emptyIcon} />
{:else if status === 'disabled'}
	<EmptyState level={2} title="Comments are turned off" icon={disabledIcon} />
{:else if status === 'error'}
	<div role="alert">
		<EmptyState
			level={2}
			title="Couldn’t load comments"
			description="Check your connection and try again."
			icon={errorIcon}
			actions={retry}
		/>
	</div>
{:else}
	<div role="alert">
		<EmptyState
			level={2}
			title="Comments are busy"
			description="YouTube is limiting requests right now."
			icon={busyIcon}
			actions={retry}
		/>
	</div>
{/if}
