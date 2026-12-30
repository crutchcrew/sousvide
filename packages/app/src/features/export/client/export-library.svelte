<!--
  Export the library: a format, what goes into its file, and a link that downloads it. The browser
  saves the file as the server streams it, so nothing is held in the page. What is unticked stays so
  from one format to the next. Without script the link still downloads the whole backup, and the
  choices are disabled: the link can't follow them.
  Browsers may refill a form after a reload, which would no longer match the link, so that is off.
-->
<script lang="ts">
	import { Button } from '@sousvide/ui/button'
	import { Checkbox } from '@sousvide/ui/checkbox'
	import { Select } from '@sousvide/ui/select'
	import { onMount } from 'svelte'

	import { EXPORT_FORMATS, isExportFormat, type ExportFormatId } from '#/lib/exports'
	import { SECTION_LABELS, type ImportSection } from '#/lib/imports'

	import {
		choices,
		chosen,
		describeFormat,
		downloadLabel,
		exportUrl,
		onlyInBackup,
	} from './export-choice'

	/** The page's language, for lists of what a format holds. */
	const { locale }: { locale: string } = $props()

	const id = $props.id()

	/* Until script runs a choice changes nothing, and one made earlier would stay on show without being asked for. */
	let mounted = $state(false)

	onMount(() => {
		mounted = true
	})

	/*
	 * Script is usually there within a moment, so the disabled controls look as they will then for a
	 * second. Dimming them at once would flicker on every load.
	 */
	const waiting = $derived(
		mounted
			? undefined
			: '**:transition-opacity **:delay-1000 **:duration-fade **:starting:opacity-100',
	)

	let format = $state<ExportFormatId>('sousvide')

	let unticked = $state<ImportSection[]>([])

	let announcement = $state('')

	const note = $derived(EXPORT_FORMATS[format].note)

	const nothing = $derived(chosen(format, unticked).length === 0)

	function pick(value: string) {
		if (isExportFormat(value)) {
			format = value
			announcement = describeFormat(value, locale)
		}
	}

	function toggle(section: ImportSection, checked: boolean) {
		unticked = checked
			? unticked.filter((existing) => existing !== section)
			: [...unticked, section]
	}
</script>

<div class="flex flex-col gap-4">
	<div class={['flex flex-col gap-1.5', waiting]}>
		<label for="{id}-format" class="text-label">Format</label>
		<Select
			id="{id}-format"
			value={format}
			disabled={!mounted}
			autocomplete="off"
			aria-describedby={note === undefined ? undefined : `${id}-note`}
			onchange={(event) => pick(event.currentTarget.value)}
		>
			{#each Object.entries(EXPORT_FORMATS) as [value, { title }] (value)}
				<option {value}>{title}</option>
			{/each}
		</Select>
		{#if note !== undefined}
			<p id="{id}-note" class="m-0 text-field-note text-muted-foreground">{note}</p>
		{/if}
	</div>
	<div class={['flex flex-col gap-2', waiting]}>
		<p id="{id}-include" class="m-0 text-field-note text-muted-foreground">
			Choose what to include
		</p>
		<div
			role="group"
			aria-labelledby="{id}-include"
			class="flex flex-col rounded-xl border [&>*+*]:border-t"
		>
			{#each choices(format) as { section, reason } (section)}
				<div class="flex min-h-11 items-center px-3.5 py-1.5">
					<Checkbox
						class="flex w-full"
						checked={reason === null && !unticked.includes(section)}
						disabled={!mounted || reason !== null}
						autocomplete="off"
						onchange={(event) => toggle(section, event.currentTarget.checked)}
					>
						<span class="flex min-w-0 flex-1 flex-wrap items-center justify-between gap-x-3">
							<span class={reason === null ? undefined : 'text-muted-foreground'}>
								{SECTION_LABELS[section]}
							</span>
							{#if reason !== null}
								<span class="text-field-note font-normal text-muted-foreground">{reason}</span>
							{/if}
						</span>
					</Checkbox>
				</div>
			{/each}
		</div>
		{#if onlyInBackup(format)}
			<p class="m-0 text-field-note text-muted-foreground">
				Dislikes and hidden channels and videos are kept only in a sousvide backup.
			</p>
		{/if}
	</div>
	<div class="flex flex-col items-start gap-2">
		<Button
			href={exportUrl(format, unticked)}
			download
			variant="secondary"
			disabled={nothing}
			aria-describedby={nothing ? `${id}-none` : undefined}
		>
			{downloadLabel(format)}
		</Button>
		{#if nothing}
			<p id="{id}-none" class="m-0 text-field-note text-muted-foreground">
				Select at least one to download.
			</p>
		{/if}
	</div>
	<p class="sr-only" role="status">{announcement}</p>
</div>
