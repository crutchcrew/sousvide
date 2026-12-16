<script lang="ts">
	import type { ComponentProps } from 'svelte'

	import { Button } from '../button'
	import DialogContent from './dialog-content.svelte'
	import DialogDescription from './dialog-description.svelte'
	import DialogFooter from './dialog-footer.svelte'
	import DialogTitle from './dialog-title.svelte'
	import Dialog from './dialog.svelte'

	type Props = Pick<ComponentProps<typeof Dialog>, 'size'> & {
		destructive?: boolean
		cancel?: string
	}

	let { size, destructive = true, cancel = 'Cancel' }: Props = $props()

	let dialog = $state<HTMLDialogElement | null>(null)

	let status = $state('No action yet')
</script>

<div class="space-y-stack">
	<Button variant="outline" onclick={() => dialog?.showModal()}>Open dialog</Button>
	<p role="status" class="text-body text-muted-foreground">{status}</p>
</div>
<Dialog {size} bind:ref={dialog}>
	<DialogContent>
		<DialogTitle>{destructive ? 'Delete this playlist?' : 'Save this playlist?'}</DialogTitle>
		<DialogDescription>
			{destructive
				? '“Weeknight dinners” and its saved order will be removed. The videos stay on their channels.'
				: '“Weeknight dinners” and its saved order will be kept. You can change it later.'}
		</DialogDescription>
		<DialogFooter>
			{#if cancel}
				<Button variant="secondary" onclick={() => dialog?.close()}>{cancel}</Button>
			{/if}
			<Button
				variant={destructive ? 'destructive' : 'primary'}
				onclick={() => {
					status = destructive
						? 'Playlist deleted in this preview'
						: 'Playlist saved in this preview'
					dialog?.close()
				}}
			>
				{destructive ? 'Delete' : 'Save'}
			</Button>
		</DialogFooter>
	</DialogContent>
</Dialog>
