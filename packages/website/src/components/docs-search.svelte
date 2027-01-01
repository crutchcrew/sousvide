<!--
	The search trigger and its dialog. The index is the JSON the build writes next to the docs
	(`search.json`), fetched on first open. Opens with ⌘K / Ctrl K. No bare-character shortcut
	such as `/`: WCAG 2.1.4 needs one to be switchable off or remappable, and it would take focus
	from whatever control the reader is on.
-->
<script module lang="ts">
	export const docsSearchKeys = [
		'docs.searchPopular',
		'docs.searchNoResults',
		'docs.searchCountOne',
		'docs.searchCount',
		'docs.search',
		'docs.searchTitle',
		'docs.searchClose',
		'docs.searchResults',
		'docs.searchLoading',
		'docs.searchUnavailable',
		'docs.searchRetry',
		'docs.searchNoResultsHelp',
		'docs.searchAsk',
		'docs.searchNavigate',
		'docs.searchOpenResult',
	] as const
</script>

<script lang="ts">
	import {
		ArrowDownIcon,
		ArrowUpIcon,
		CornerDownLeftIcon,
		FileTextIcon,
		HashIcon,
		SearchIcon,
		TriangleAlertIcon,
	} from '@lucide/svelte'
	import { Button } from '@sousvide/ui/button'
	import { Dialog, DialogContent, DialogTitle } from '@sousvide/ui/dialog'
	import { tick } from 'svelte'

	import { format } from '../i18n/format'
	import type { Locale } from '../i18n/locales'
	import { docsRoute } from '../routes'
	import type { SearchEntry } from '../search'
	import { groupBySection, searchIndex, type SearchResult } from './docs-search-results'

	let {
		messages,
		linkLocale,
		indexUrl,
		popular = [],
		discussionsUrl,
		class: className,
	}: {
		messages: Record<(typeof docsSearchKeys)[number], string>
		/** The locale whose routes the results lead to. */
		linkLocale: Locale
		/** Where the JSON index is served. */
		indexUrl: string
		/** Slugs listed before anything is typed. */
		popular?: readonly string[]
		/** Where the "no results" help sends the reader. */
		discussionsUrl?: string
		class?: string
	} = $props()

	type Index =
		| { state: 'idle' }
		| { state: 'loading' }
		| { state: 'failed' }
		| { state: 'ready'; entries: SearchEntry[] }

	let dialog = $state<HTMLDialogElement | null>(null)

	let input = $state<HTMLInputElement | null>(null)

	let query = $state('')

	let active = $state(0)

	let index = $state<Index>({ state: 'idle' })

	let shortcut = $state('Ctrl K')

	$effect(() => {
		// Apple keyboards say ⌘; everything else says Ctrl.
		if (/Mac|iPhone|iPad/u.test(navigator.userAgent)) {
			shortcut = '⌘K'
		}
	})

	const entries = $derived(index.state === 'ready' ? index.entries : [])

	function popularResults(): SearchResult[] {
		return popular.flatMap((slug) => {
			const entry = entries.find((candidate) => candidate.slug === slug)

			return entry
				? [
						{
							id: slug,
							slug,
							section: messages['docs.searchPopular'],
							title: [{ text: entry.label ?? entry.title, marked: false }],
							detail: [{ text: entry.description, marked: false }],
							kind: 'page' as const,
							score: 0,
						},
					]
				: []
		})
	}

	const results = $derived(query.trim() === '' ? popularResults() : searchIndex(entries, query))

	const groups = $derived(
		query.trim() === ''
			? [{ section: messages['docs.searchPopular'], results }]
			: groupBySection(results),
	)

	const flat = $derived(groups.flatMap((group) => group.results))

	const typed = $derived(query.trim() !== '')

	const status = $derived.by(() => {
		if (index.state !== 'ready' || !typed) {
			return ''
		}

		if (flat.length === 0) {
			return format(messages['docs.searchNoResults'], { query: query.trim() })
		}

		return flat.length === 1
			? messages['docs.searchCountOne']
			: format(messages['docs.searchCount'], { count: `${flat.length}` })
	})

	function hrefOf(result: SearchResult): string {
		const route = docsRoute(result.slug, { locale: linkLocale })

		return result.hash === undefined ? route : `${route}#${result.hash}`
	}

	async function load() {
		if (index.state === 'loading' || index.state === 'ready') {
			return
		}

		index = { state: 'loading' }

		try {
			const response = await fetch(indexUrl)

			if (!response.ok) {
				throw new Error(`${response.status}`)
			}

			// SAFETY: the same build writes the index next to the pages, from `buildSearchIndex`.
			const loaded = (await response.json()) as SearchEntry[]

			index = { state: 'ready', entries: loaded }
		} catch {
			index = { state: 'failed' }
		}
	}

	function open() {
		dialog?.showModal()
		load().catch(() => 0)
		tick()
			.then(() => input?.select())
			.catch(() => 0)
	}

	function onWindowKeydown(event: KeyboardEvent) {
		if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
			event.preventDefault()

			if (dialog?.open === true) {
				dialog.close()
			} else {
				open()
			}
		}
	}

	function move(step: 1 | -1) {
		if (flat.length === 0) {
			return
		}

		active = (active + step + flat.length) % flat.length

		tick()
			.then(() =>
				document
					.querySelector(`#docs-search-option-${active}`)
					?.scrollIntoView({ block: 'nearest' }),
			)
			.catch(() => 0)
	}

	function onInputKeydown(event: KeyboardEvent) {
		if (event.key === 'ArrowDown') {
			event.preventDefault()
			move(1)
		} else if (event.key === 'ArrowUp') {
			event.preventDefault()
			move(-1)
		} else if (event.key === 'Escape') {
			// A search field clears itself on Escape first; here Escape always closes.
			event.preventDefault()
			dialog?.close()
		} else if (event.key === 'Enter') {
			const result = flat[active]

			if (result) {
				event.preventDefault()
				// Closed first: a heading on the current page only changes the fragment, and the dialog would stay over it.
				dialog?.close()
				location.assign(hrefOf(result))
			}
		}
	}

	function oninput() {
		active = 0
	}
</script>

<svelte:window onkeydown={onWindowKeydown} />

<button
	type="button"
	class={[
		'hidden h-9 w-44 shrink-0 cursor-pointer items-center gap-2 rounded-full border-0 bg-search-fill pr-2 pl-3 text-left text-body text-muted-foreground transition-shadow duration-button ease-interaction hover:shadow-hover md:inline-flex lg:w-55 xl:w-70',
		className,
	]}
	aria-keyshortcuts="Control+K Meta+K"
	onclick={open}
>
	<SearchIcon aria-hidden="true" class="size-4.5 shrink-0" />
	<span class="min-w-0 flex-1 truncate">{messages['docs.search']}</span>
	<kbd
		aria-hidden="true"
		class="inline-flex h-5 min-w-5 items-center justify-center rounded-md bg-search-go px-1.5 font-sans text-caption font-medium text-muted-foreground"
	>
		{shortcut}
	</kbd>
</button>
<Button
	variant="ghost"
	icon
	class="max-md:size-11 max-md:min-h-11 md:hidden"
	aria-label={messages['docs.searchTitle']}
	aria-keyshortcuts="Control+K Meta+K"
	onclick={open}
>
	<SearchIcon aria-hidden="true" class="size-5" />
</Button>

<Dialog
	bind:ref={dialog}
	aria-labelledby="docs-search-title"
	class="mt-[max(10vh,40px)] mb-auto max-h-[min(600px,calc(100vh-5rem))] w-[calc(100%-1.5rem)] max-w-160"
	onclose={() => {
		query = ''
		active = 0
	}}
>
	<DialogContent class="max-h-[inherit] gap-0 overflow-hidden rounded-[1.25rem] p-0">
		<DialogTitle id="docs-search-title" class="sr-only">
			{messages['docs.searchTitle']}
		</DialogTitle>
		<div class="flex h-15 shrink-0 items-center gap-3 border-b pr-3 pl-5">
			<SearchIcon aria-hidden="true" class="size-5.5 shrink-0 text-muted-foreground" />
			<input
				bind:this={input}
				bind:value={query}
				{oninput}
				onkeydown={onInputKeydown}
				type="search"
				role="combobox"
				aria-expanded={index.state === 'ready' && flat.length > 0}
				aria-controls={index.state === 'ready' && flat.length > 0
					? 'docs-search-results'
					: undefined}
				aria-activedescendant={flat.length > 0 ? `docs-search-option-${active}` : undefined}
				aria-autocomplete="list"
				aria-label={messages['docs.searchTitle']}
				autocomplete="off"
				spellcheck="false"
				placeholder={messages['docs.search']}
				class="h-full min-w-0 flex-1 appearance-none border-0 bg-transparent text-[1.0625rem] font-medium text-foreground outline-none placeholder:text-muted-foreground [&::-webkit-search-cancel-button]:hidden"
			/>
			<!-- The name comes from the content, so it keeps the visible "Esc" a speech-control user would say (WCAG 2.5.3) -->
			<Button variant="ghost" onclick={() => dialog?.close()}>
				<span class="sr-only">{messages['docs.searchClose']}</span>
				<kbd class="font-sans text-caption font-medium text-muted-foreground">Esc</kbd>
			</Button>
		</div>

		<!-- svelte-ignore a11y_no_noninteractive_tabindex -- a scrolling region must take focus so the keyboard can scroll it -->
		<div
			class="min-h-0 flex-1 overflow-y-auto p-1.5"
			tabindex="0"
			role="region"
			aria-label={messages['docs.searchResults']}
		>
			{#if index.state === 'loading' || index.state === 'idle'}
				<div
					class="flex flex-col gap-2 p-2"
					role="status"
					aria-label={messages['docs.searchLoading']}
				>
					{#each [0, 1, 2] as row (row)}
						<div class="h-13 animate-pulse rounded-lg bg-skeleton motion-reduce:animate-none"></div>
					{/each}
				</div>
			{:else if index.state === 'failed'}
				<div class="flex flex-col items-center gap-1 px-6 py-12 text-center">
					<span class="mb-2 inline-flex size-10 items-center justify-center rounded-xl bg-muted">
						<TriangleAlertIcon aria-hidden="true" class="size-5" />
					</span>
					<p class="m-0 text-heading">{messages['docs.searchUnavailable']}</p>
					<Button
						variant="outline"
						class="mt-3"
						onclick={() => {
							index = { state: 'idle' }
							load().catch(() => 0)
						}}
					>
						{messages['docs.searchRetry']}
					</Button>
				</div>
			{:else if flat.length === 0}
				<div class="flex flex-col items-center gap-1 px-6 py-12 text-center">
					<span class="mb-2 inline-flex size-10 items-center justify-center rounded-xl bg-muted">
						<SearchIcon aria-hidden="true" class="size-5" />
					</span>
					<p class="m-0 text-heading">
						{format(messages['docs.searchNoResults'], { query: query.trim() })}
					</p>
					<p class="m-0 max-w-[36ch] text-body leading-normal text-muted-foreground">
						{messages['docs.searchNoResultsHelp']}
						{#if discussionsUrl}
							<a
								href={discussionsUrl}
								rel="noopener noreferrer"
								class="font-medium text-foreground hover:text-muted-foreground"
							>
								{messages['docs.searchAsk']}
							</a>
						{/if}
					</p>
				</div>
			{:else}
				<div id="docs-search-results" role="listbox" aria-label={messages['docs.searchTitle']}>
					{#each groups as group (group.section)}
						<div role="group" aria-label={group.section} class="[&+&]:mt-1">
							<div
								aria-hidden="true"
								class="truncate px-2.5 pt-2 pb-1 text-caption font-semibold text-muted-foreground"
							>
								{group.section}
							</div>
							{#each group.results as result (result.id)}
								{const position = $derived(flat.indexOf(result))}
								<a
									id={`docs-search-option-${position}`}
									role="option"
									href={hrefOf(result)}
									tabindex="-1"
									aria-selected={position === active}
									onpointermove={() => (active = position)}
									onclick={() => dialog?.close()}
									class="grid min-h-13 grid-cols-[1.125rem_minmax(0,1fr)_1.125rem] items-center gap-3 rounded-lg px-2.5 py-2 text-foreground no-underline aria-selected:bg-menu-hover"
								>
									{#if result.kind === 'heading'}
										<HashIcon aria-hidden="true" class="size-4.5 text-muted-foreground" />
									{:else}
										<FileTextIcon aria-hidden="true" class="size-4.5 text-muted-foreground" />
									{/if}
									<span class="flex min-w-0 flex-col gap-0.5">
										<span class="truncate text-label">
											{#each result.title as part, i (i)}{#if part.marked}<mark
														class="rounded-xs bg-hover px-0.5 font-bold text-foreground"
													>
														{part.text}
													</mark>{:else}{part.text}{/if}{/each}
										</span>
										<span class="truncate text-card-meta text-muted-foreground">
											{#each result.detail as part, i (i)}{#if part.marked}<mark
														class="rounded-xs bg-hover px-0.5 font-bold text-foreground"
													>
														{part.text}
													</mark>{:else}{part.text}{/if}{/each}
										</span>
									</span>
									<CornerDownLeftIcon
										aria-hidden="true"
										class={[
											'size-4.5 text-muted-foreground',
											position === active ? 'opacity-100' : 'opacity-0',
										]}
									/>
								</a>
							{/each}
						</div>
					{/each}
				</div>
			{/if}
		</div>

		<div role="status" class="sr-only">{status}</div>

		<div
			aria-hidden="true"
			class="flex min-h-11 shrink-0 items-center gap-4 border-t px-4 text-caption text-muted-foreground max-md:hidden"
		>
			<span class="inline-flex items-center gap-1.5">
				<kbd class="inline-flex h-5 min-w-5 items-center justify-center rounded-md bg-muted px-1.5">
					<ArrowUpIcon class="size-3" />
				</kbd>
				<kbd class="inline-flex h-5 min-w-5 items-center justify-center rounded-md bg-muted px-1.5">
					<ArrowDownIcon class="size-3" />
				</kbd>
				{messages['docs.searchNavigate']}
			</span>
			<span class="inline-flex items-center gap-1.5">
				<kbd class="inline-flex h-5 min-w-5 items-center justify-center rounded-md bg-muted px-1.5">
					<CornerDownLeftIcon class="size-3" />
				</kbd>
				{messages['docs.searchOpenResult']}
			</span>
			<span class="inline-flex items-center gap-1.5">
				<kbd class="inline-flex h-5 min-w-5 items-center justify-center rounded-md bg-muted px-1.5">
					Esc
				</kbd>
				{messages['docs.searchClose']}
			</span>
		</div>
	</DialogContent>
</Dialog>
