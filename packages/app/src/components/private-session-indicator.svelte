<!--
  Shows in the header while the tab is in a private session, with what the session covers and the way
  out. It is there signed out too: the session belongs to the tab, not to the account.
-->
<script lang="ts">
	import { LogOutIcon, VenetianMaskIcon } from '@lucide/svelte'
	import { Button } from '@sousvide/ui/button'
	import { Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger } from '@sousvide/ui/menu'
	import { toast } from '@sousvide/ui/toast'

	import { endPrivateSession, isUnrecorded, onPrivateSession } from '#/lib/private-session'

	const id = $props.id()

	let active = $state(false)

	$effect(() =>
		onPrivateSession((on) => {
			active = on
		}),
	)

	/* Not so while the player is still loading: it then starts after the session, and records. */
	function staysUnrecorded(): boolean {
		const videoId = new URLSearchParams(location.search).get('v')

		return location.pathname === '/watch' && videoId !== null && isUnrecorded(videoId)
	}

	function end() {
		if (!endPrivateSession()) {
			toast({ message: 'Could not end the private session. Close this tab instead.' })

			return
		}

		toast({
			message: staysUnrecorded()
				? 'Private session ended. This video stays unrecorded until you open it again.'
				: 'Private session ended',
		})
	}
</script>

{#if active}
	<Menu>
		<MenuTrigger>
			{#snippet child({ props })}
				<Button
					{...props}
					variant="secondary"
					aria-label="Private session"
					class="max-md:w-9 max-md:px-0"
				>
					<VenetianMaskIcon class="size-4.5" strokeWidth={1.75} aria-hidden="true" />
					<span class="max-md:hidden">Private</span>
				</Button>
			{/snippet}
		</MenuTrigger>
		<MenuContent
			align="end"
			label="Private session"
			sideOffset={8}
			class="w-80 max-w-[calc(100vw-16px)] rounded-xl p-1.5"
		>
			<div id="{id}-covers" class="flex flex-col gap-2 px-2.5 py-2 text-body text-muted-foreground">
				<p class="m-0 text-menu-heading text-foreground">This tab is private</p>
				<p class="m-0">
					What you watch and open here is not added to your history, saved positions or
					recommendations. A link you open in a new tab is not private.
				</p>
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
				End private session
			</MenuItem>
		</MenuContent>
	</Menu>
{/if}
