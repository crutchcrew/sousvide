<script lang="ts">
	import { SearchIcon, XIcon } from '@lucide/svelte'
	import { Chip } from '@sousvide/ui/chip'
	import { formatCompact } from '@sousvide/ui/format'
	import { tick, type Snippet } from 'svelte'
	import { cubicOut } from 'svelte/easing'
	import { MediaQuery } from 'svelte/reactivity'
	import type { TransitionConfig } from 'svelte/transition'

	import type { AislistReportState } from '#/lib/aislist-report'
	import { describeLink, formatDescription } from '#/lib/format-description'

	import SubscribeButton from '#/components/subscribe-button.svelte'

	import ChannelMenu from './channel-menu.svelte'
	import LinkLogo, { logoUrl } from './link-logo.svelte'

	interface Profile {
		id: string
		displayName: string | null
		handle: string | null
		description: string
		subscribers: number | null
		videos: number | null
		about: {
			description: string
			links: { title: string; url: string }[]
			country: string | null
			joined: string | null
		} | null
	}

	let {
		profile,
		totalViews,
		initialSubscribed,
		isAuthenticated,
		report = null,
		signInHref = '/signin',
		searchHref = null,
		searchOpen = false,
		searchQuery = null,
		aboutOpen = false,
		banner,
		avatar,
		tabs,
	}: {
		profile: Profile
		totalViews: number | null
		initialSubscribed: boolean
		isAuthenticated: boolean
		/** Null when the channel can't be reported to AiSList from here. */
		report?: AislistReportState | null
		signInHref?: string
		searchHref?: string | null
		searchOpen?: boolean
		searchQuery?: string | null
		aboutOpen?: boolean
		banner?: Snippet
		avatar: Snippet
		tabs?: Snippet
		/* Astro types every slot as `children`; the named slots above arrive as props. */
		children?: Snippet
	} = $props()

	const meta = $derived(
		[
			profile.subscribers === null ? null : `${formatCompact(profile.subscribers)} subscribers`,
			profile.videos === null ? null : `${formatCompact(profile.videos)} videos`,
			totalViews === null
				? null
				: `${formatCompact(totalViews)} ${totalViews === 1 ? 'view' : 'views'}`,
			profile.about?.joined ? `Joined ${profile.about.joined.replace(/^Joined\s+/u, '')}` : null,
		]
			.filter((value) => value !== null)
			.join(' • '),
	)

	/* YouTube flattens the header's own description to one line and cuts it short, links included. */
	const description = $derived((profile.about?.description || profile.description).trim())

	/* A blank line would take one of the two lines the collapsed view has. */
	const preview = $derived(description.replaceAll(/\n\s*\n/gu, '\n'))

	/* Svelte allows one $props.id() per component; derive both ids from it. */
	const id = $props.id()

	const descriptionId = `${id}-description`

	const searchId = `${id}-search`

	/* Initial page/catalog states become local interaction state after hydration. */
	// svelte-ignore state_referenced_locally
	let expanded = $state(aboutOpen)

	// svelte-ignore state_referenced_locally
	let open = $state(searchOpen)

	// svelte-ignore state_referenced_locally
	let query = $state(searchQuery ?? '')

	let input = $state<HTMLInputElement>()

	let trigger = $state<HTMLButtonElement>()

	/* One query per instance, read live so a mid-session preference change applies to the next reveal; svelte/reactivity returns false on the server. */
	const reducedMotion = new MediaQuery('prefers-reduced-motion: reduce')

	/* Matches Tailwind's `md` (48rem): below it the trigger sits at the right end of the bar and the field grows leftward. */
	const narrow = new MediaQuery('width < 48rem')

	/* The field grows out of the trigger (the 2.25rem square) and shrinks back into it, so the magnifier never moves. */
	function reveal(_node: Element): TransitionConfig {
		const fromRight = narrow.current

		return {
			duration: reducedMotion.current ? 0 : 200,
			easing: cubicOut,
			css: (progress: number) => {
				const inset = `calc((1 - ${progress}) * (100% - 2.25rem))`

				return `clip-path: inset(0 ${fromRight ? `0 0 ${inset}` : `${inset} 0 0`} round 9999px)`
			},
		}
	}

	async function openSearch() {
		open = true
		await tick()
		input?.focus()
	}

	async function closeSearch(restoreFocus = true) {
		open = false
		query = ''
		await tick()

		if (restoreFocus) {
			trigger?.focus()
		}
	}

	function clearSearch() {
		if (query) {
			query = ''
			input?.focus()
		} else {
			closeSearch()
		}
	}
</script>

<div class="mx-auto flex w-full max-w-400 min-w-0 flex-col gap-5 px-gutter">
	{@render banner?.()}
	<div class="flex flex-wrap items-center gap-x-4 gap-y-3">
		{@render avatar()}
		<div class="flex min-w-0 grow basis-60 flex-col gap-1">
			<h1 class="text-title leading-tight tracking-[-0.015em] wrap-anywhere">
				{profile.displayName ?? profile.handle}
			</h1>
			<div class="flex flex-col text-body leading-[1.45] text-muted-foreground">
				{#if profile.handle}<div class="font-semibold">@{profile.handle}</div>{/if}
				{#if meta}<div>{meta}</div>{/if}
			</div>
		</div>
		<div class="flex items-center gap-2">
			<SubscribeButton channelId={profile.id} {initialSubscribed} {isAuthenticated} {signInHref} />
			{#if isAuthenticated}
				<ChannelMenu
					channelId={profile.id}
					channelName={profile.displayName ?? profile.handle}
					{report}
				/>
			{/if}
		</div>
	</div>

	{#if description || profile.about?.country || profile.about?.links.length}
		<div class="max-w-2xl text-body leading-normal">
			<div id={descriptionId} class="flex flex-col gap-2">
				{#if expanded}
					{#if description}<div class="wrap-anywhere whitespace-pre-wrap">
							{@html formatDescription(description, logoUrl)}
						</div>{/if}
					{#if profile.about}
						{#if profile.about.country}
							<dl class="flex gap-1 text-muted-foreground">
								<dt>Country</dt>
								<dd>{profile.about.country}</dd>
							</dl>
						{/if}
						{#if profile.about.links.length > 0}
							<ul class="flex flex-wrap gap-2">
								{#each profile.about.links as link (link.url)}
									{@const target = describeLink(link.url)}
									<li class="min-w-0">
										<Chip
											href={target.href}
											rel={target.internal ? undefined : 'noreferrer noopener nofollow'}
											target={target.internal ? undefined : '_blank'}
											title={target.host}
											class="max-w-full"
										>
											<LinkLogo brand={target.brand} />
											<span class="truncate">
												{link.title || target.label}
											</span>
										</Chip>
									</li>
								{/each}
							</ul>
						{/if}
					{/if}
				{:else if description}
					<div class="line-clamp-2 wrap-anywhere whitespace-pre-wrap">
						{@html formatDescription(preview, logoUrl)}
					</div>
				{/if}
			</div>
			<button
				type="button"
				aria-expanded={expanded}
				aria-controls={descriptionId}
				onclick={() => (expanded = !expanded)}
				class="mt-1 inline-flex min-h-11 cursor-pointer items-center text-muted-foreground outline-none hover:text-foreground focus-visible:rounded-md focus-visible:ring-3 focus-visible:ring-ring"
			>
				{expanded ? 'Less' : 'More'}
			</button>
		</div>
	{/if}
</div>

{#if tabs || searchHref}
	<!-- iOS Safari rounds this bar's sticky offset apart from the header's by up to a point and a half, so the bar reaches 2px under the header to keep the page from showing through the seam. -->
	<div
		class="sticky top-[calc(var(--header-h)-2px)] z-10 -mt-0.5 glass pt-0.5 max-sm:border-b max-sm:border-border"
	>
		<div class="mx-auto w-full max-w-400 px-gutter">
			<div class="flex min-w-0 items-center gap-3 sm:border-b sm:border-border">
				{#if tabs}<div class="min-w-0">{@render tabs()}</div>{/if}
				{#if searchHref}
					<!-- The field and the trigger share one cell so the field can collapse over the trigger while it leaves. -->
					<div class="grid min-w-0 max-md:ml-auto max-md:max-w-full max-md:shrink-0">
						{#if open}
							<!-- svelte-ignore a11y_no_noninteractive_element_interactions -- Escape from the field or its clear button bubbles here -->
							<form
								id={searchId}
								role="search"
								aria-label="Search this channel"
								action={searchHref}
								in:reveal
								out:reveal
								onsubmit={() => {
									query = query.trim()
									input?.blur()
								}}
								onkeydown={(event) => {
									if (event.key === 'Escape') {
										event.preventDefault()
										closeSearch()
									}
								}}
								onfocusout={(event) => {
									if (!query && !event.currentTarget.contains(event.relatedTarget as Node | null))
										closeSearch(false)
								}}
								class="group col-start-1 row-start-1 flex h-9 w-70 max-w-full min-w-42 items-center gap-2 rounded-full bg-search pr-0.5 pl-2 transition-[background-color,box-shadow] duration-hover has-focus-visible:bg-field-focus-fill has-focus-visible:shadow-[var(--field-focus-inset),0_0_0_3px_var(--ring)] max-md:pr-2 max-md:pl-3"
							>
								<SearchIcon
									aria-hidden="true"
									class="size-5 shrink-0 text-muted-foreground transition-colors duration-hover group-has-focus-visible:text-foreground max-md:order-last"
								/>
								<input
									bind:this={input}
									bind:value={query}
									type="search"
									name="q"
									aria-label="Search this channel"
									placeholder="Search this channel"
									class="min-w-0 flex-1 bg-transparent text-control text-foreground outline-none placeholder:text-muted-foreground [&::-webkit-search-cancel-button]:hidden"
								/>
								<button
									type="button"
									aria-label={query ? 'Clear search' : 'Close search'}
									onclick={clearSearch}
									class="relative flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-full text-muted-foreground transition-[background-color,box-shadow] duration-hover outline-none before:absolute before:-inset-1.5 hover:bg-hover focus-visible:ring-3 focus-visible:ring-ring active:bg-hover active:shadow-press"
								>
									<XIcon aria-hidden="true" class="size-4.5" />
								</button>
							</form>
						{:else}
							<button
								bind:this={trigger}
								type="button"
								aria-label="Search this channel"
								aria-expanded="false"
								onclick={openSearch}
								class="relative col-start-1 row-start-1 flex size-9 shrink-0 cursor-pointer items-center justify-center rounded-full text-foreground transition-[background-color,box-shadow,color] duration-button ease-interaction outline-none before:absolute before:-inset-1 hover:bg-ghost-hover focus-visible:ring-3 focus-visible:ring-ring active:bg-ghost-hover active:shadow-press-inset"
							>
								<SearchIcon aria-hidden="true" class="size-5" />
							</button>
						{/if}
					</div>
				{/if}
			</div>
		</div>
	</div>
{/if}
