<!--
  Shows in the header while the tab is in a private session, with what the session covers and the way
  out. It is there signed out too: the session belongs to the tab, not to the account. When the browser
  won't say whether the tab is in one, it says that nothing is recorded, and why.
-->
<script lang="ts">
	import { CircleHelpIcon, LogOutIcon, VenetianMaskIcon } from '@lucide/svelte'
	import { Button } from '@sousvide/ui/button'
	import { Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger } from '@sousvide/ui/menu'
	import { toast } from '@sousvide/ui/toast'

	import { endPrivateSession, isUnrecorded, onPrivateSession } from '#/lib/private-session'

	const id = $props.id()

	let active = $state(false)

	/* Nothing is recorded, but only because the browser refuses the tab its storage. */
	let unknown = $state(false)

	const label = $derived(unknown ? 'Not recording' : 'Private session')

	$effect(() =>
		onPrivateSession((on, unsure) => {
			active = on
			unknown = unsure
		}),
	)

	/* Not so while the player is still loading: it then starts after the session, and records. */
	function staysUnrecorded(): boolean {
		const videoId = new URLSearchParams(location.search).get('v')

		return location.pathname === '/watch' && videoId !== null && isUnrecorded(videoId)
	}

	function end() {
		// Read first: ending it also makes it known.
		const wasUnknown = unknown

		if (!endPrivateSession()) {
			toast({
				message: wasUnknown
					? 'This browser still blocks this tab’s storage. Allow it for this site, then reload.'
					: 'Could not end the private session. Close this tab instead.',
			})

			return
		}

		const ended = wasUnknown ? 'This tab records again' : 'Private session ended'

		toast({
			message: staysUnrecorded()
				? `${ended}. This video stays unrecorded until you open it again.`
				: ended,
		})
	}
</script>

{#if active}
	<Menu>
		<MenuTrigger>
			{#snippet child({ props })}
				<!-- Below desktop the open search covers the row up to a button of the icon's width. -->
				<Button
					{...props}
					variant="secondary"
					aria-label={label}
					class="max-desktop:group-data-search-open/header:w-9 max-desktop:group-data-search-open/header:px-0 max-md:w-9 max-md:px-0"
				>
					{#if unknown}
						<CircleHelpIcon class="size-4.5" strokeWidth={1.75} aria-hidden="true" />
					{:else}
						<VenetianMaskIcon class="size-4.5" strokeWidth={1.75} aria-hidden="true" />
					{/if}
					<span class="max-desktop:group-data-search-open/header:hidden max-md:hidden">
						{unknown ? label : 'Private'}
					</span>
				</Button>
			{/snippet}
		</MenuTrigger>
		<MenuContent
			align="end"
			{label}
			sideOffset={8}
			class="w-80 max-w-[calc(100vw-16px)] rounded-xl p-1.5"
		>
			<div id="{id}-covers" class="flex flex-col gap-2 px-2.5 py-2 text-body text-muted-foreground">
				{#if unknown}
					<p class="m-0 text-menu-heading text-foreground">This tab may be private</p>
					<p class="m-0">
						This browser blocks this tab’s storage, so there is no telling whether you started a
						private session here. Until it is clear, what you watch and open here is not added to
						your history, saved positions or recommendations. Recording again ends a private session
						in this tab.
					</p>
				{:else}
					<p class="m-0 text-menu-heading text-foreground">This tab is private</p>
					<p class="m-0">
						What you watch and open here is not added to your history, saved positions or
						recommendations. A link you open in a new tab is not private.
					</p>
				{/if}
				<p class="m-0">
					You are not anonymous: your browser history, this server’s logs and YouTube can still show
					it. Anything you save, like, subscribe to or mark as watched is kept.
				</p>
			</div>
			<MenuSeparator />
			<MenuItem onSelect={end} aria-describedby="{id}-covers">
				{#snippet icon()}
					<LogOutIcon strokeWidth={1.75} />
				{/snippet}
				{unknown ? 'Record in this tab' : 'End private session'}
			</MenuItem>
		</MenuContent>
	</Menu>
{/if}
