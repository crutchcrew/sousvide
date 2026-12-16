<script lang="ts">
	import { Button } from '../button'
	import { toast, type ToastItem } from './toast-state.svelte'
	import Toast from './toast.svelte'
	import Toaster from './toaster.svelte'

	interface Props {
		queue?: boolean
	}

	let { queue = true }: Props = $props()

	let status = $state('No action yet')

	let dismissed = $state<number[]>([])

	const examples = [
		{
			name: 'With action',
			item: {
				id: 0,
				message: 'Saved to Watch later',
				action: {
					label: 'Undo',
					onclick: () => {
						status = 'Undone'
					},
				},
			},
		},
		{ name: 'Text only', item: { id: 1, message: 'Link copied', action: null } },
		{
			name: 'Long text',
			item: {
				id: 2,
				message: 'Removed “Crispy rice, three ways” from History',
				action: {
					label: 'Undo',
					onclick: () => {
						status = 'History restored'
					},
				},
			},
		},
		{
			name: 'Link action',
			item: {
				id: 3,
				message: 'Saved to Watch later',
				action: { label: 'View', href: '#toast-status' },
			},
		},
	] satisfies { name: string; item: ToastItem }[]
</script>

<div class="space-y-stack">
	{#each examples as { name, item } (item.id)}
		<div class="space-y-2">
			<p class="text-caption text-muted-foreground">{name}</p>
			{#if !dismissed.includes(item.id)}
				<Toast
					{item}
					onDismiss={() => (dismissed = [...dismissed, item.id])}
					onPause={() => (status = 'Dismissal paused')}
					onResume={() => (status = 'Dismissal resumed')}
				/>
			{/if}
		</div>
	{/each}
	<div class="flex flex-wrap gap-3">
		<Button variant="outline" onclick={() => (dismissed = [])}>Reset examples</Button>
		{#if queue}
			<Button onclick={() => toast({ message: 'Preferences saved.' })}>Show toast</Button>
			<Button
				variant="outline"
				onclick={() =>
					toast({
						message: 'Video removed from feed.',
						action: {
							label: 'Undo',
							onclick: () => {
								status = 'Video restored'
								return
							},
						},
					})}
			>
				With undo
			</Button>
			<Button
				variant="outline"
				onclick={() =>
					toast({
						message: 'An action you can retry.',
						action: {
							label: 'Retry',
							onclick: () => {
								status = 'Try again'
								return false
							},
						},
					})}
			>
				Keep on retry
			</Button>
			<Button
				variant="outline"
				onclick={() =>
					toast({
						message: 'Dismiss this when ready.',
						duration: 86_400_000,
						action: { label: 'Dismiss', onclick: () => undefined },
					})}
			>
				Persistent
			</Button>
		{/if}
	</div>
	<p id="toast-status" role="status" class="text-body text-muted-foreground">{status}</p>
</div>
{#if queue}<Toaster />{/if}
