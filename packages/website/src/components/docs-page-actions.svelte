<!-- Copy page as Markdown (with a menu to view it), and a link to edit the source on GitHub. -->
<script module lang="ts">
	export const docsPageActionsKeys = [
		'docs.copiedToClipboard',
		'docs.copied',
		'docs.copyPage',
		'docs.pageActions',
		'docs.viewAsMarkdown',
		'docs.editOnGitHub',
	] as const
</script>

<script lang="ts">
	import { CheckIcon, ChevronDownIcon, CopyIcon, FileIcon, PencilIcon } from '@lucide/svelte'
	import { Button } from '@sousvide/ui/button'
	import { ButtonGroup } from '@sousvide/ui/button-group'
	import { Menu, MenuContent, MenuItem, MenuTrigger } from '@sousvide/ui/menu'
	import { onDestroy } from 'svelte'

	let {
		messages,
		markdownUrl,
		editUrl,
	}: {
		messages: Record<(typeof docsPageActionsKeys)[number], string>
		/** The page's Markdown, served at `<page>.md`. */
		markdownUrl: string
		/** Omitted when the build has no repository to edit. */
		editUrl?: string
	} = $props()

	const RESET_MS = 1600

	let copied = $state(false)

	let group = $state<HTMLElement | null>(null)

	let reset: ReturnType<typeof setTimeout> | null = null

	onDestroy(() => {
		clearTimeout(reset ?? undefined)
	})

	async function copyPage() {
		// Clipboard is missing on insecure origins and can be denied: then nothing changes.
		if (!('clipboard' in navigator)) {
			return
		}

		try {
			const response = await fetch(markdownUrl)

			if (!response.ok) {
				return
			}

			await navigator.clipboard.writeText(await response.text())
		} catch {
			return
		}

		copied = true
		clearTimeout(reset ?? undefined)
		reset = setTimeout(() => {
			copied = false
		}, RESET_MS)
	}
</script>

<div class="flex flex-wrap items-center gap-2">
	<!-- Announces the copy for screen readers; the button label changes too, but focus stays put. -->
	<span role="status" class="sr-only">{copied ? messages['docs.copiedToClipboard'] : ''}</span>
	<Menu>
		<div bind:this={group} class="inline-flex">
			<ButtonGroup>
				<Button variant="secondary" onclick={copyPage} class="max-desktop:min-h-11">
					{#if copied}
						<CheckIcon aria-hidden="true" class="size-4.5 text-success" />
						{messages['docs.copied']}
					{:else}
						<CopyIcon aria-hidden="true" class="size-4.5" />
						{messages['docs.copyPage']}
					{/if}
				</Button>
				<MenuTrigger>
					{#snippet child({ props })}
						<Button
							{...props}
							variant="secondary"
							icon
							aria-label={messages['docs.pageActions']}
							class="max-desktop:min-h-11 max-desktop:w-11"
						>
							<ChevronDownIcon aria-hidden="true" class="size-4.5" />
						</Button>
					{/snippet}
				</MenuTrigger>
			</ButtonGroup>
		</div>
		<MenuContent anchor={group} label={messages['docs.pageActions']}>
			<MenuItem href={markdownUrl}>
				{#snippet icon()}<FileIcon />{/snippet}
				{messages['docs.viewAsMarkdown']}
			</MenuItem>
		</MenuContent>
	</Menu>
	{#if editUrl}
		<Button variant="outline" href={editUrl} rel="noopener noreferrer" class="max-desktop:min-h-11">
			<PencilIcon aria-hidden="true" class="size-4.5" />
			{messages['docs.editOnGitHub']}
		</Button>
	{/if}
</div>
