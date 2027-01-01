<!--
  Import a file from another app. There is no source picker: the server recognizes the format from the
  file's contents, then the person sees what it found and chooses what to import. Reading a file
  imports nothing; the chosen kinds are saved only when the action is pressed, from a fresh read of
  the same file. The file stays in the browser until then.
-->
<script lang="ts">
	import { FileIcon, UploadIcon } from '@lucide/svelte'
	import { Button } from '@sousvide/ui/button'
	import { Checkbox } from '@sousvide/ui/checkbox'
	import { Progress } from '@sousvide/ui/progress'
	import { onDestroy, tick } from 'svelte'

	import {
		SECTION_LABELS,
		type ImportPreview,
		type ImportResult,
		type ImportSection,
	} from '#/lib/imports'
	import { exactText } from '#/lib/plural'

	import TonalNotice from '#/components/tonal-notice.svelte'

	import type { ImportMessages } from '../shared/messages'
	import {
		cancelWarming,
		readEvents,
		requestImport,
		requestPreview,
		responseFailure,
		type ImportProgress,
	} from './import-requests'
	import {
		ACCEPT,
		ACCEPT_LABEL,
		countText,
		formatSize,
		foundSections,
		importLabel,
		initialSelection,
		ISSUES_URL,
		MAX_UPLOAD_BYTES,
		needsPacking,
		PROVIDERS,
		reportLine,
		TAKEOUT_URL,
		uploadName,
	} from './import-state'
	import { isLooseTakeout, takeoutBody } from './takeout-files'
	import WarmingProgress from './warming-progress.svelte'

	interface Picked {
		/** What is uploaded: the file as it is, or loose Takeout files packed into one ZIP. */
		body: Blob
		name: string
		size: number
	}

	type Stage =
		| { name: 'idle' }
		| { name: 'reading'; picked: Picked }
		| { name: 'unrecognized'; picked: Picked }
		| { name: 'preview'; picked: Picked; preview: ImportPreview }
		| { name: 'importing'; picked: Picked; preview: ImportPreview }
		| { name: 'warming'; picked: Picked; result: ImportResult; progress: ImportProgress | null }
		| { name: 'finished'; picked: Picked; result: ImportResult }
		/** `preview` is null when reading failed, and set when the import did, so Try again repeats the right request. */
		| { name: 'failed'; picked: Picked; message: string; preview: ImportPreview | null }

	const { messages, locale }: { messages: ImportMessages; locale: string } = $props()

	const id = $props.id()

	let stage = $state.raw<Stage>({ name: 'idle' })

	/* The kinds to import: rebuilt from every file's real contents, kept when an import is cancelled. */
	let selected = $state<ImportSection[]>([])

	let pickProblem = $state('')

	let over = $state(false)

	let input = $state<HTMLInputElement>()

	let root = $state<HTMLElement>()

	/*
	 * Set by the last thing the person did here. A new state moves focus to its first action only
	 * after keyboard use, so a click is never followed by focus jumping somewhere else.
	 */
	let usingKeyboard = false

	let previousStage = 'idle'

	let controller: AbortController | null = null

	let cancelled = false

	/*
	 * Rows are saved by the time the server answers; after that only feeds are being fetched,
	 * which keeps going without the page.
	 */
	const busy = $derived(stage.name === 'importing')

	/* The welcome flow listens: it can't be left while the file is being saved. */
	$effect(() => {
		globalThis.dispatchEvent(
			new CustomEvent('import:progress', {
				detail: { busy, finished: stage.name === 'finished' },
			}),
		)
	})

	$effect(() => {
		const { name } = stage

		if (name !== previousStage) {
			previousStage = name

			if (usingKeyboard) {
				tick().then(() => root?.querySelector<HTMLElement>('[data-autofocus]')?.focus())
			}
		}
	})

	onDestroy(() => controller?.abort())

	async function pick(files: File[]) {
		pickProblem = ''

		if (files.length === 0) {
			return
		}

		const size = files.reduce((total, file) => total + file.size, 0)

		if (size > MAX_UPLOAD_BYTES) {
			pickProblem = `${uploadName(files, messages)} is over ${formatSize(MAX_UPLOAD_BYTES, locale)}, the most one import takes.`

			return
		}

		try {
			const loose = needsPacking(files) || (await isLooseTakeout(files[0]))
			const body = loose ? await takeoutBody(files) : files[0]

			await read({ body, name: uploadName(files, messages), size })
		} catch (error) {
			pickProblem = error instanceof Error ? error.message : 'Could not read that file'
		}
	}

	async function read(picked: Picked) {
		controller?.abort()
		controller = new AbortController()
		stage = { name: 'reading', picked }

		const outcome = await requestPreview(picked.body, controller.signal)

		if (outcome.kind === 'found') {
			selected = initialSelection(outcome.preview)
			stage = { name: 'preview', picked, preview: outcome.preview }
		} else if (outcome.kind === 'unrecognized') {
			stage = { name: 'unrecognized', picked }
		} else if (outcome.kind === 'cancelled') {
			stage = { name: 'idle' }
		} else {
			stage = { name: 'failed', picked, message: outcome.message, preview: null }
		}
	}

	async function runImport(picked: Picked, preview: ImportPreview) {
		controller?.abort()
		controller = new AbortController()
		cancelled = false
		stage = { name: 'importing', picked, preview }

		try {
			const response = await requestImport(picked.body, selected, controller.signal)

			if (!response.ok || response.body === null) {
				stage = {
					name: 'failed',
					picked,
					message: await responseFailure(response),
					preview,
				}

				return
			}

			const result = await readEvents(response.body, (partial, progress) => {
				stage = { name: 'warming', picked, result: partial, progress }
			})

			stage = { name: 'finished', picked, result }
		} catch {
			// A cancel goes back to the choices, with what was ticked still ticked.
			stage = cancelled
				? { name: 'preview', picked, preview }
				: {
						name: 'failed',
						picked,
						message: 'Could not reach the server. Check your connection and try again',
						preview,
					}
		}
	}

	/*
	 * Before the server answers, cancelling drops the request and the server stops before saving
	 * anything unless it had already begun; once rows are saved they stay, and cancelling only stops
	 * the fetching of channels and feeds.
	 */
	async function cancel() {
		if (stage.name === 'importing') {
			cancelled = true
			controller?.abort()
		}

		await cancelWarming()
	}

	function reset() {
		controller?.abort()
		stage = { name: 'idle' }
		selected = []
		pickProblem = ''
	}

	function toggle(section: ImportSection, checked: boolean) {
		selected = checked
			? [...selected, section]
			: selected.filter((existing) => existing !== section)
	}

	function onchange(event: Event & { currentTarget: HTMLInputElement }) {
		const files = [...(event.currentTarget.files ?? [])]
		event.currentTarget.value = ''
		pick(files)
	}

	function ondrop(event: DragEvent) {
		event.preventDefault()
		over = false
		pick([...(event.dataTransfer?.files ?? [])])
	}

	const found = $derived(stage.name === 'preview' ? foundSections(stage.preview) : [])

	/* Said when the server has read the file: what it is and what it holds. */
	const announcement = $derived.by(() => {
		if (stage.name === 'reading') {
			return `Reading ${stage.picked.name}`
		}

		if (stage.name !== 'preview') {
			return ''
		}

		const { preview } = stage
		const holds = found.map((section) => countText(section, preview.counts[section] ?? 0, messages))

		return holds.length === 0
			? `${preview.format} export recognized. Nothing to import.`
			: `${preview.format} export recognized. It holds ${holds.join(', ')}.`
	})

	const partial = $derived.by(() => {
		if (stage.name !== 'finished') {
			return false
		}

		const { result } = stage

		return (
			result.errors.length > 0 ||
			selected.some((section) => (result.sections?.[section]?.skipped ?? 0) > 0)
		)
	})
</script>

{#snippet fileBox(picked: Picked, detail: string)}
	<div class="flex min-w-0 items-center gap-3 rounded-xl border px-3.5 py-3">
		<FileIcon class="size-5.5 flex-none text-muted-foreground" aria-hidden="true" />
		<div class="flex min-w-0 flex-col gap-0.5">
			<span class="truncate text-label font-semibold" title={picked.name}>{picked.name}</span>
			<span class="text-field-note text-muted-foreground">{detail}</span>
		</div>
	</div>
{/snippet}

<!-- svelte-ignore a11y_no_static_element_interactions -- only records whether the last input was the keyboard -->
<div
	bind:this={root}
	class="flex flex-col gap-4"
	onkeydown={() => (usingKeyboard = true)}
	onpointerdown={() => (usingKeyboard = false)}
>
	{#if stage.name === 'idle'}
		<div
			role="group"
			aria-label="Drop your export file"
			data-over={over || undefined}
			class="flex flex-col items-center gap-2 rounded-xl border-[1.5px] border-dashed border-check-edge px-4 py-5 text-center text-label data-over:border-foreground data-over:bg-muted"
			ondragover={(event) => {
				event.preventDefault()
				over = true
			}}
			ondragleave={() => (over = false)}
			{ondrop}
		>
			<UploadIcon class="size-7 text-muted-foreground" aria-hidden="true" />
			<strong class="font-semibold">Drop your export file here</strong>
			<span class="text-field-note text-muted-foreground">Supports {PROVIDERS} exports.</span>
			<span class="text-field-note text-muted-foreground">{ACCEPT_LABEL}</span>
			<Button type="button" variant="secondary" data-autofocus onclick={() => input?.click()}>
				Choose a file
			</Button>
			<input
				bind:this={input}
				id="{id}-file"
				type="file"
				multiple
				accept={ACCEPT}
				class="sr-only"
				tabindex="-1"
				aria-hidden="true"
				{onchange}
			/>
		</div>
		<p class="m-0 text-field-note text-muted-foreground">
			From Google Takeout: on
			<a
				class="font-medium text-foreground hover:text-muted-foreground"
				href={TAKEOUT_URL}
				target="_blank"
				rel="noopener noreferrer"
			>
				takeout.google.com
			</a>, select “YouTube and YouTube Music” and choose JSON as the history format (the default,
			HTML, can’t be imported). Then drop the .zip here.
		</p>
		{#if pickProblem !== ''}
			<TonalNotice tone="error" role="alert">{pickProblem}</TonalNotice>
		{/if}
	{:else if stage.name === 'reading'}
		{@render fileBox(stage.picked, formatSize(stage.picked.size, locale))}
		<div role="status" class="flex flex-col gap-2">
			<Progress value={null} label="Reading {stage.picked.name}…" />
			<div>
				<Button type="button" variant="ghost" data-autofocus onclick={reset}>Cancel</Button>
			</div>
		</div>
	{:else if stage.name === 'unrecognized'}
		<TonalNotice tone="error" role="alert">
			<strong>Data format is not recognized</strong><br />
			{stage.picked.name} isn’t an export we can read, so nothing was added.
			<div class="mt-2">
				<Button type="button" data-autofocus onclick={reset}>Choose another file</Button>
			</div>
			<p class="mt-2 mb-0 text-muted-foreground">
				We support {PROVIDERS}. Think this file should work?
				<a
					class="font-medium text-foreground hover:text-muted-foreground"
					href={ISSUES_URL}
					target="_blank"
					rel="noopener noreferrer"
				>
					Report it on GitHub
				</a>; nothing from your file is sent.
			</p>
		</TonalNotice>
	{:else if stage.name === 'preview'}
		{const preview = $derived(stage.preview)}
		{const picked = $derived(stage.picked)}
		{@render fileBox(picked, `${preview.format} export · ${formatSize(picked.size, locale)}`)}
		{#if preview.format === 'TubeHaus'}
			<p class="m-0 text-field-note text-muted-foreground">
				{#if preview.positions}
					{exactText(messages.positions, preview.positions)}
				{/if}
				Subscription groups, Shorts recommendations and YouTube Music activity stay in TubeHaus.
			</p>
		{/if}
		{#if found.length === 0}
			<TonalNotice tone="warn">
				<strong>Nothing to import</strong><br />
				This {preview.format} export has no supported entries.
			</TonalNotice>
			<div><Button type="button" data-autofocus onclick={reset}>Choose another file</Button></div>
		{:else}
			{#if found.length === 1}
				<div class="flex flex-col gap-2">
					<p id="{id}-found" class="m-0 text-field-note text-muted-foreground">
						Found in this file
					</p>
					<div
						aria-labelledby="{id}-found"
						role="group"
						class="flex min-h-11 items-center justify-between gap-2.5 rounded-xl border px-3.5 py-1.5 text-label"
					>
						<span>{SECTION_LABELS[found[0]]}</span>
						<span class="text-field-note font-normal text-muted-foreground tabular-nums">
							{countText(found[0], preview.counts[found[0]] ?? 0, messages)}
						</span>
					</div>
				</div>
			{:else}
				<div class="flex flex-col gap-2">
					<p id="{id}-found" class="m-0 text-field-note text-muted-foreground">
						Choose what to import
					</p>
					<div
						role="group"
						aria-labelledby="{id}-found"
						class="flex flex-col rounded-xl border [&>*+*]:border-t"
					>
						{#each found as section (section)}
							<div class="flex min-h-11 items-center gap-2.5 px-3.5 py-1.5">
								<Checkbox
									class="flex w-full"
									checked={selected.includes(section)}
									onchange={(event) => toggle(section, event.currentTarget.checked)}
								>
									<span class="flex flex-1 items-center justify-between gap-3">
										<span>{SECTION_LABELS[section]}</span>
										<span class="text-field-note font-normal text-muted-foreground tabular-nums">
											{countText(section, preview.counts[section] ?? 0, messages)}
										</span>
									</span>
								</Checkbox>
							</div>
						{/each}
					</div>
				</div>
			{/if}
			<div class="flex flex-wrap items-center gap-2">
				<Button
					type="button"
					disabled={selected.length === 0}
					data-autofocus={selected.length === 0 ? undefined : ''}
					aria-describedby={found.length > 1 && selected.length === 0 ? `${id}-none` : undefined}
					onclick={() => runImport(picked, preview)}
				>
					{importLabel(found)}
				</Button>
				<Button type="button" variant="ghost" onclick={reset}>Choose another file</Button>
			</div>
			{#if found.length > 1 && selected.length === 0}
				<p id="{id}-none" class="m-0 text-field-note text-muted-foreground">
					Select at least one to import.
				</p>
			{/if}
		{/if}
		{#if preview.errors.length > 0}
			<TonalNotice tone="warn">
				{#each preview.errors as error (error)}<p class="m-0">{error}</p>{/each}
			</TonalNotice>
		{/if}
	{:else if stage.name === 'importing' || stage.name === 'warming'}
		{@render fileBox(stage.picked, formatSize(stage.picked.size, locale))}
		<div role="status" aria-label="Import progress" class="flex flex-col gap-2">
			{#if stage.name === 'warming'}
				<WarmingProgress class="max-w-none" progress={stage.progress} {locale} />
				<p class="m-0 text-field-note text-muted-foreground">
					Saved. You can leave this page; the channels keep loading in the background.
				</p>
			{:else}
				<Progress value={null} label="Importing {stage.picked.name}…" />
				<p class="m-0 text-field-note text-muted-foreground">
					Keep this page open while the file uploads; the import then keeps running.
				</p>
			{/if}
			<div>
				<Button type="button" variant="ghost" data-autofocus onclick={cancel}>Cancel</Button>
			</div>
		</div>
	{:else if stage.name === 'finished'}
		{const result = $derived(stage.result)}
		{@render fileBox(
			stage.picked,
			`${result.format ?? ''} export · ${formatSize(stage.picked.size, locale)}`,
		)}
		<TonalNotice tone="ok" role="status">
			<strong>Import finished.</strong> These were added to your library on this instance.
		</TonalNotice>
		<ul class="m-0 flex list-none flex-col p-0 text-label">
			{#each selected as section (section)}
				{const counts = $derived(result.sections?.[section])}
				{#if counts}
					<li class="flex items-center justify-between gap-3 border-b py-2 last:border-b-0">
						<span>{SECTION_LABELS[section]}</span>
						<span class="text-muted-foreground">{reportLine(counts, messages)}</span>
					</li>
				{/if}
			{/each}
		</ul>
		{#if partial}
			<TonalNotice tone="warn" role="alert">
				{#if result.errors.length > 0}
					{#each result.errors as error (error)}<p class="m-0">{error}</p>{/each}
				{:else}
					Some entries couldn’t be read and were skipped. You can import the file again from
					Settings → Data.
				{/if}
			</TonalNotice>
		{/if}
		<div>
			<Button type="button" variant="ghost" data-autofocus onclick={reset}>
				Choose another file
			</Button>
		</div>
	{:else}
		{const picked = $derived(stage.picked)}
		{const failedPreview = $derived(stage.preview)}
		{@render fileBox(picked, formatSize(picked.size, locale))}
		<TonalNotice tone="error" role="alert">
			<strong>We couldn’t {failedPreview === null ? 'read' : 'import'} {picked.name}.</strong>
			Nothing was added.
			<span class="block whitespace-pre-line text-muted-foreground">{stage.message}</span>
			<div class="mt-2 flex flex-wrap gap-2">
				<Button
					type="button"
					data-autofocus
					onclick={() => (failedPreview === null ? read(picked) : runImport(picked, failedPreview))}
				>
					Try again
				</Button>
				<Button type="button" variant="ghost" onclick={reset}>Choose another file</Button>
			</div>
		</TonalNotice>
	{/if}
	<p class="sr-only" role="status">{announcement}</p>
	<p class="m-0 text-field-note text-muted-foreground">
		Files are read on this server and aren’t sent anywhere else. Importing adds what’s in the file;
		it doesn’t sign in to YouTube or another app.
	</p>
</div>
