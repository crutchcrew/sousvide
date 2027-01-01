<script lang="ts" module>
	import type { ClassValue } from 'svelte/elements'

	function fileKey(file: File): string {
		return `${file.name}-${file.size}-${file.lastModified}`
	}
</script>

<script lang="ts">
	import { FileIcon, UploadIcon, XIcon } from '@lucide/svelte'

	import { fillPlaceholder, formatFileSize, type FileUploadStrings } from './file-upload.utils'

	interface Props {
		accept?: string
		class?: ClassValue
		/** The empty drop zone's headline; defaults to a generic prompt. */
		title?: string | null
		/** A line under the headline, such as what an upload adds. */
		helper?: string | null
		/** The accepted-types line; defaults to the `accept` list. */
		meta?: string | null
		disabled?: boolean
		maxSize?: number
		multiple?: boolean
		/** Replaces the English text the component writes itself. */
		strings?: Partial<FileUploadStrings>
		/** BCP 47 tag the file sizes are formatted in. */
		locale?: string
		onselect: (files: File[]) => void
	}

	let {
		accept,
		class: className,
		title,
		helper,
		meta,
		disabled = false,
		maxSize,
		multiple = true,
		strings,
		locale = 'en',
		onselect,
	}: Props = $props()

	const heading = $derived(title ?? 'Drag & drop or click to upload')

	const text = $derived<FileUploadStrings>({
		dropzone: `${heading}. Press to choose ${multiple ? 'files' : 'a file'}`,
		drop: multiple ? 'Drop files here' : 'Drop file here',
		maxSize: 'Max {size}',
		tooLarge: 'Files over the {size} limit were not added',
		replace: '{name}. Drop or press to replace the file',
		remove: 'Remove {name}',
		selected: 'Selected files',
		...strings,
	})

	let input: HTMLInputElement

	let dragOver = $state(false)

	let files = $state.raw<File[]>([])

	let error = $state<string | null>(null)

	// `dragenter` and `dragleave` also fire for children, so count them to know when the pointer truly left.
	let dragDepth = 0

	function setFiles(next: File[]) {
		files = next
		onselect(next)
	}

	function addFiles(added: File[]) {
		error = null
		let valid = added

		if (maxSize) {
			valid = added.filter((file) => file.size <= maxSize)

			if (valid.length < added.length) {
				error = fillPlaceholder(text.tooLarge, 'size', formatFileSize(maxSize, locale))
			}
		}

		if (valid.length === 0) {
			return
		}

		if (!multiple) {
			return setFiles(valid.slice(0, 1))
		}

		const known = new Set(files.map((f) => fileKey(f)))

		const fresh = valid.filter((file) => {
			const key = fileKey(file)

			if (known.has(key)) {
				return false
			}

			known.add(key)

			return true
		})

		if (fresh.length > 0) {
			setFiles([...files, ...fresh])
		}
	}

	function remove(target: File) {
		setFiles(files.filter((file) => file !== target))
	}

	function open() {
		if (!disabled) {
			input.click()
		}
	}

	function ondragenter(event: DragEvent) {
		event.preventDefault()

		if (disabled) {
			return
		}

		dragDepth += 1
		dragOver = true
	}

	function ondragleave(event: DragEvent) {
		event.preventDefault()
		dragDepth -= 1

		if (dragDepth === 0) {
			dragOver = false
		}
	}

	function ondrop(event: DragEvent) {
		event.preventDefault()
		dragDepth = 0
		dragOver = false

		if (!disabled) {
			addFiles([...(event.dataTransfer?.files ?? [])])
		}
	}

	function onkeydown(event: KeyboardEvent) {
		if ((event.key === 'Enter' || event.key === ' ') && !disabled) {
			event.preventDefault()
			input.click()
		}
	}

	function onchange() {
		addFiles([...(input.files ?? [])])
		input.value = ''
	}
</script>

{#snippet fileInfo(file: File)}
	<FileIcon aria-hidden="true" class="size-4 shrink-0 text-muted-foreground" />
	<div class="min-w-0 flex-1">
		<p class="truncate text-label text-foreground">{file.name}</p>
		<p class="text-caption text-muted-foreground">{formatFileSize(file.size, locale)}</p>
	</div>
{/snippet}

{#snippet removeButton(file: File)}
	<button
		type="button"
		aria-label={fillPlaceholder(text.remove, 'name', file.name)}
		{disabled}
		class="shrink-0 rounded-xl p-1 text-muted-foreground transition-transform hover:scale-110 hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none active:scale-90 motion-reduce:transition-none"
		onclick={(event) => {
			event.stopPropagation()
			remove(file)
		}}
	>
		<XIcon aria-hidden="true" class="size-4" />
	</button>
{/snippet}

<div data-slot="file-upload" class={['file-upload', className]}>
	<!-- The dropzone below is the control: it owns the accessible name and the keyboard activation.
	     This input is only ever clicked through the ref, so it sits outside the dropzone and out of
	     the accessibility tree: nested inside it, it was an unlabelled field within another control. -->
	<input
		bind:this={input}
		{accept}
		{disabled}
		{multiple}
		{onchange}
		aria-hidden="true"
		class="sr-only"
		tabindex="-1"
		type="file"
	/>

	{#if !multiple && files.length > 0}
		{const file = $derived(files[0])}
		<!-- Single-file mode: the picked file replaces the empty area but still takes a drop or click to swap it. -->
		<div
			data-drag-over={dragOver ? '' : undefined}
			class={[
				'flex cursor-pointer items-center gap-3 rounded-2xl border-2 border-dashed px-4 py-4',
				'border-input hover:border-muted-foreground hover:bg-muted',
				'data-drag-over:border-accent data-drag-over:bg-accent/5',
				'transition-[color,background-color,border-color] duration-normal motion-reduce:transition-none',
				disabled && 'pointer-events-none opacity-45',
			]}
			onclick={open}
			{ondragenter}
			{ondragleave}
			ondragover={(event) => event.preventDefault()}
			{ondrop}
			role="presentation"
		>
			<div
				role="button"
				aria-label={fillPlaceholder(text.replace, 'name', file.name)}
				tabindex={disabled ? -1 : 0}
				class="flex min-w-0 flex-1 items-center gap-3 rounded-xl focus-visible:ring-3 focus-visible:ring-ring focus-visible:outline-none"
				{onkeydown}
			>
				{@render fileInfo(file)}
			</div>
			{@render removeButton(file)}
		</div>
	{:else}
		<div
			role="button"
			aria-label={text.dropzone}
			tabindex={disabled ? -1 : 0}
			data-drag-over={dragOver ? '' : undefined}
			class={[
				'group/zone relative flex cursor-pointer flex-col items-center justify-center rounded-2xl border-2 border-dashed px-6 py-10',
				'border-input hover:border-muted-foreground hover:bg-muted',
				'data-drag-over:border-accent data-drag-over:bg-accent/5',
				'transition-[color,background-color,border-color] duration-normal motion-reduce:transition-none',
				'focus-visible:ring-3 focus-visible:ring-ring focus-visible:outline-none',
				disabled && 'pointer-events-none opacity-45',
			]}
			onclick={open}
			{ondragenter}
			{ondragleave}
			ondragover={(event) => event.preventDefault()}
			{ondrop}
			{onkeydown}
		>
			<UploadIcon
				aria-hidden="true"
				class="mb-3 size-10 text-muted-foreground transition-[color,translate,scale] duration-slow group-data-drag-over/zone:-translate-y-1 group-data-drag-over/zone:scale-115 group-data-drag-over/zone:text-foreground motion-reduce:transition-none"
			/>
			<p class="text-label text-foreground">
				{dragOver ? text.drop : heading}
			</p>
			{#if helper}
				<p class="mt-1 max-w-100 text-center text-field-note text-muted-foreground">{helper}</p>
			{/if}
			<p class="mt-1 text-field-note text-muted-foreground">
				{meta ?? (accept ? accept.replace(/,/g, ', ') : 'Any file type')}
				{maxSize
					? ` • ${fillPlaceholder(text.maxSize, 'size', formatFileSize(maxSize, locale))}`
					: ''}
			</p>
		</div>
	{/if}

	{#if error}
		<p class="m-0 text-field-note font-medium text-destructive" role="alert">{error}</p>
	{/if}

	{#if multiple && files.length > 0}
		<ul aria-label={text.selected} class="space-y-2">
			{#each files as file (fileKey(file))}
				<li
					class="flex items-center gap-3 rounded-xl border bg-muted/50 px-3 py-2 transition-[opacity,scale] duration-normal motion-reduce:transition-none starting:scale-95 starting:opacity-0"
				>
					{@render fileInfo(file)}
					{@render removeButton(file)}
				</li>
			{/each}
		</ul>
	{/if}
</div>

<style>
	@layer theme, base, components, utilities;

	@layer components {
		.file-upload {
			display: flex;
			flex-direction: column;
			gap: calc(var(--spacing) * 3);
			width: 100%;
		}
	}
</style>
