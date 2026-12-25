<!-- Header account menu. The avatar is rendered by Astro and passed in as the slot. -->
<script lang="ts">
	import {
		BookOpenIcon,
		ContrastIcon,
		LogOutIcon,
		SettingsIcon,
		VenetianMaskIcon,
	} from '@lucide/svelte'
	import { Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger } from '@sousvide/ui/menu'
	import { toast } from '@sousvide/ui/toast'
	import type { Snippet } from 'svelte'

	import type { ColorScheme, ThemeStrings } from '#/lib/appearance'
	import { onPrivateSession, startPrivateSession } from '#/lib/private-session'

	import ThemeSwitcher from './theme-switcher.svelte'

	let {
		name,
		handle,
		scheme = $bindable(),
		docs = false,
		themeStrings,
		children,
	}: {
		name: string | null
		handle?: string | null
		scheme: ColorScheme
		/** Whether this user may read the instance documentation: admins, or everyone with SOUSVIDE_PUBLIC_DOCS. */
		docs?: boolean
		themeStrings: ThemeStrings
		children: Snippet
	} = $props()

	const handleText = $derived(handle?.replace(/^@/u, '') ?? '')

	const row =
		'h-9 cursor-pointer gap-3 rounded-lg px-2.5 py-0 text-body font-normal transition-[background-color,box-shadow,color,border-color] duration-hover ease-[ease] hover:bg-menu-item-hover focus:bg-transparent focus-visible:bg-menu-item-hover focus-visible:ring-1 focus-visible:ring-field-focus-edge focus-visible:ring-inset active:bg-menu-item-pressed'

	let signOutForm = $state<HTMLFormElement | null>(null)

	let privateSession = $state(false)

	$effect(() =>
		onPrivateSession((active) => {
			privateSession = active
		}),
	)

	function goPrivate() {
		toast({
			message: startPrivateSession()
				? 'Private session started in this tab'
				: 'This browser blocks tab storage, so a private session can’t start',
		})
	}
</script>

<Menu>
	<MenuTrigger>
		{#snippet child({ props })}
			<button
				{...props}
				type="button"
				aria-label="Account menu"
				class="flex shrink-0 cursor-pointer rounded-full outline-none focus-visible:ring-2 focus-visible:ring-ring"
			>
				{@render children()}
			</button>
		{/snippet}
	</MenuTrigger>
	<MenuContent
		align="end"
		label="Account"
		sideOffset={8}
		class="w-70 max-w-[calc(100vw-16px)] rounded-xl border-raised p-1.5 shadow-md ring-0"
	>
		<div class="flex min-w-0 flex-col gap-0.5 px-2.5 py-2">
			<div class="truncate text-menu-heading">{name || handleText || 'Account'}</div>
			{#if handleText && name}
				<div class="truncate text-menu-meta text-muted-foreground">{handleText}</div>
			{/if}
		</div>
		<MenuSeparator />
		<MenuItem href="/account" class={row}>
			{#snippet icon()}
				<SettingsIcon strokeWidth={1.75} />
			{/snippet}
			Settings
		</MenuItem>
		<!-- The header's indicator ends it. -->
		{#if !privateSession}
			<MenuItem onSelect={goPrivate} class={row}>
				{#snippet icon()}
					<VenetianMaskIcon strokeWidth={1.75} />
				{/snippet}
				Start private session
			</MenuItem>
		{/if}
		{#if docs}
			<MenuItem href="/docs" class={row}>
				{#snippet icon()}
					<BookOpenIcon strokeWidth={1.75} />
				{/snippet}
				Documentation
			</MenuItem>
		{/if}
		<div class="flex h-10 items-center justify-between gap-3 pr-1 pl-2.5 text-body">
			<span class="flex items-center gap-3">
				<ContrastIcon
					class="size-4.5 shrink-0 text-muted-foreground"
					strokeWidth={1.75}
					aria-hidden="true"
				/>
				Theme
			</span>
			<ThemeSwitcher bind:scheme authenticated menu strings={themeStrings} />
		</div>
		<MenuSeparator />
		<!-- A real form post, as the header's no-script form makes. `submit()` fires no submit event, so the view-transition router leaves it to a full navigation. -->
		<form method="post" action="/signout" bind:this={signOutForm} class="contents">
			<MenuItem onSelect={() => signOutForm?.submit()} class={row}>
				{#snippet icon()}
					<LogOutIcon strokeWidth={1.75} />
				{/snippet}
				Sign out
			</MenuItem>
		</form>
	</MenuContent>
</Menu>
