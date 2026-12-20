<script lang="ts">
	import { SearchIcon, XIcon } from '@lucide/svelte'
	import { tick, type Snippet } from 'svelte'
	import { cubicOut } from 'svelte/easing'
	import { MediaQuery } from 'svelte/reactivity'
	import type { TransitionConfig } from 'svelte/transition'

	import SubscribeButton from '#/components/subscribe-button.svelte'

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
			canonicalUrl: string | null
			country: string | null
			joined: string | null
			views: string | null
		} | null
	}

	let {
		profile,
		initialSubscribed,
		isAuthenticated,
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
		initialSubscribed: boolean
		isAuthenticated: boolean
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

	const compact = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 })

	const meta = $derived(
		[
			profile.subscribers === null ? null : `${compact.format(profile.subscribers)} subscribers`,
			profile.videos === null ? null : `${compact.format(profile.videos)} videos`,
			profile.about?.views ?? null,
		]
			.filter((value) => value !== null)
			.join(' • '),
	)

	const description = $derived(profile.description || profile.about?.description)

	const aboutDescription = $derived(profile.about?.description || description)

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

	function linkHost(url: string): string {
		try {
			return new URL(url).hostname.replace(/^www\./u, '')
		} catch {
			return url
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

<div class="flex min-w-0 flex-col gap-5">
	{@render banner?.()}
	<div class="flex flex-wrap items-center gap-x-4 gap-y-3">
		{@render avatar()}
		<div class="flex min-w-0 flex-[1_1_240px] flex-col gap-1">
			<h1 class="text-title leading-[1.25] tracking-[-0.015em] [overflow-wrap:anywhere]">
				{profile.displayName ?? profile.handle}
			</h1>
			<div class="flex flex-col text-body leading-[1.45] text-muted-foreground">
				{#if profile.handle}<div class="font-semibold">@{profile.handle}</div>{/if}
				{#if meta}<div>{meta}</div>{/if}
			</div>
		</div>
		<SubscribeButton channelId={profile.id} {initialSubscribed} {isAuthenticated} {signInHref} />
	</div>

	{#if description || profile.about}
		<div class="max-w-2xl text-body leading-normal">
			<div id={descriptionId} class="flex flex-col gap-2">
				{#if expanded}
					{#if aboutDescription}<p class="[overflow-wrap:anywhere] whitespace-pre-wrap">
							{aboutDescription}
						</p>{/if}
					{#if profile.about}
						<dl class="flex flex-wrap gap-x-4 gap-y-0.5 text-muted-foreground">
							{#if profile.about.joined}<div class="flex gap-1">
									<dt>Joined</dt>
									<dd>{profile.about.joined.replace(/^Joined\s+/u, '')}</dd>
								</div>{/if}
							{#if profile.about.country}<div class="flex gap-1">
									<dt>Country</dt>
									<dd>{profile.about.country}</dd>
								</div>{/if}

							{#if profile.about.canonicalUrl}
								<div class="min-w-0 [overflow-wrap:anywhere]">
									<dt class="sr-only">Channel URL</dt>
									<dd>
										<a
											href={profile.about.canonicalUrl}
											rel="noopener noreferrer nofollow"
											class="text-foreground hover:text-muted-foreground"
										>
											{profile.about.canonicalUrl}
										</a>
									</dd>
								</div>
							{/if}
						</dl>
						{#if profile.about.links.length > 0}
							<ul class="flex flex-wrap gap-x-4 gap-y-0.5">
								{#each profile.about.links as link (link.url)}
									<li class="min-w-0 [overflow-wrap:anywhere]">
										<a
											href={link.url}
											rel="noopener noreferrer nofollow"
											target="_blank"
											class="text-muted-foreground hover:text-foreground"
										>
											{link.title || linkHost(link.url)}
										</a><span class="ml-1 text-caption text-muted-foreground">
											({linkHost(link.url)})
										</span>
									</li>
								{/each}
							</ul>
						{/if}
					{/if}
				{:else if description}
					<p class="line-clamp-2 [overflow-wrap:anywhere] whitespace-pre-wrap">{description}</p>
				{/if}
			</div>
			<button
				type="button"
				aria-expanded={expanded}
				aria-controls={descriptionId}
				onclick={() => (expanded = !expanded)}
				class="mt-1 inline-flex min-h-11 cursor-pointer items-center text-muted-foreground hover:text-foreground focus-visible:rounded-md focus-visible:ring-[3px] focus-visible:ring-ring focus-visible:outline-none"
			>
				{expanded ? 'Less' : 'More'}
			</button>
		</div>
	{/if}
</div>

{#if tabs || searchHref}
	<!-- iOS Safari rounds this bar's sticky offset apart from the header's by up to a point and a half, so the glass reaches 2px under the header to keep the page from showing through the seam. It ends at the screen edges: iOS zooms the whole page out to fit anything wider, even though `body` clips it. -->
	<div
		class="sticky top-(--header-h) z-10 -mx-gutter flex min-w-0 items-center gap-3 border-b border-border px-gutter before:pointer-events-none before:absolute before:inset-x-[calc(50%-50vw)] before:-top-0.5 before:bottom-0 before:-z-1 before:glass before:content-[''] sm:mx-0 sm:px-0"
	>
		{#if tabs}<div class="min-w-0 flex-[0_1_auto]">{@render tabs()}</div>{/if}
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
						class="group relative col-start-1 row-start-1 flex h-9 w-70 max-w-full min-w-42 items-center gap-2 rounded-full bg-search-fill pr-0.5 pl-2 transition-[background-color,box-shadow] duration-hover has-[:focus-visible]:bg-field-focus-fill has-[:focus-visible]:bg-none has-[:focus-visible]:shadow-[inset_0_0_0_1px_var(--field-focus-edge),0_0_0_3px_var(--ring)] max-md:pr-2 max-md:pl-3"
					>
						<SearchIcon
							aria-hidden="true"
							class="size-5 shrink-0 text-muted-foreground transition-colors duration-hover group-has-[:focus-visible]:text-foreground max-md:order-last"
						/>
						<input
							bind:this={input}
							bind:value={query}
							type="search"
							name="q"
							aria-label="Search this channel"
							placeholder="Search this channel"
							class="min-w-0 flex-1 border-0 bg-transparent text-control text-foreground outline-none placeholder:text-muted-foreground [&::-webkit-search-cancel-button]:hidden"
						/>
						<button
							type="button"
							aria-label={query ? 'Clear search' : 'Close search'}
							onclick={clearSearch}
							class="relative flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-full text-muted-foreground transition-[background-color,box-shadow] duration-hover before:absolute before:top-1/2 before:left-1/2 before:size-11 before:-translate-1/2 hover:bg-hover focus-visible:ring-[3px] focus-visible:ring-ring focus-visible:outline-none active:bg-hover active:shadow-press"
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
						class="relative col-start-1 row-start-1 flex size-9 shrink-0 cursor-pointer items-center justify-center rounded-full border border-transparent text-foreground transition-[background-color,box-shadow,color] duration-button ease-interaction before:absolute before:top-1/2 before:left-1/2 before:size-11 before:-translate-1/2 hover:bg-ghost-hover focus-visible:ring-[3px] focus-visible:ring-ring focus-visible:outline-none active:bg-ghost-hover active:shadow-press-inset motion-reduce:transition-none"
					>
						<SearchIcon aria-hidden="true" class="size-5" />
					</button>
				{/if}
			</div>
		{/if}
	</div>
{/if}
