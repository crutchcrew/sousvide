<!--
  The Player tab: arrow-key skip, keyboard shortcuts, preferred qualities, the lowest quality the player may offer, dislike counts, SponsorBlock and DeArrow. Autoplay is the switch in the control bar.
  With script the form saves through `PATCH /api/account/preferences`. Without it the form posts to its page, which saves through the
  same command: each checkbox posts a hidden 'false' before its 'true', and each slider, which needs script to move, gives way to a select.
-->
<script lang="ts">
	import { qualityBadge } from '@sousvide/player/engine/quality'
	import { Button } from '@sousvide/ui/button'
	import { Checkbox } from '@sousvide/ui/checkbox'
	import { formatSeconds } from '@sousvide/ui/format'
	import { Select } from '@sousvide/ui/select'
	import { Slider } from '@sousvide/ui/slider'

	import {
		MINIMUM_QUALITIES,
		QUALITY_PREFERENCES,
		qualityLabel,
		type MinimumQuality,
		type QualityPreference,
	} from '#/features/player/shared/preferences'
	import { announceTitlesChange } from '#/lib/list-changes'
	import { savePreferences } from '#/lib/save-preferences'
	import type { SponsorBlockPreferences } from '#/lib/sponsorblock'

	import DeArrowSettings from './dearrow-settings.svelte'
	import SponsorBlockSettings from './sponsorblock-settings.svelte'

	interface Props {
		playbackDiagnostics: boolean
		/** The page's language, for the length of a skip. */
		locale: string
		seekStep: number
		keyboardShortcuts: boolean
		quality: QualityPreference
		cellularQuality: QualityPreference
		minimumQuality: MinimumQuality
		sponsorblock: boolean
		sponsorblockSegmentsOnHover: boolean
		sponsorblockCategories: SponsorBlockPreferences
		/** The instance has SponsorBlock turned on (`SOUSVIDE_SPONSORBLOCK_URL` is not empty). */
		sponsorblockAvailable: boolean
		dearrowTitles: boolean
		dearrowThumbnails: boolean
		dearrowCasual: boolean
		/** The instance has DeArrow turned on (`SOUSVIDE_DEARROW_URL` is not empty). */
		dearrowAvailable: boolean
		/** The instance has a DeArrow thumbnail server (`SOUSVIDE_DEARROW_THUMBNAIL_URL` is not empty). */
		dearrowThumbnailsAvailable: boolean
		showDislikes: boolean
		/** The instance has a dislike source (`SOUSVIDE_YOUTUBE_DISLIKES_ENABLED` is not `false`). */
		dislikesAvailable: boolean
		/** The page was reached by the redirect after a form post that saved. */
		saved: boolean
	}

	const props: Props = $props()

	/* The page is server-rendered with these; the form owns them from here on. */
	// svelte-ignore state_referenced_locally
	let playbackDiagnostics = $state(props.playbackDiagnostics)

	// svelte-ignore state_referenced_locally
	let seekStep = $state(props.seekStep)

	// svelte-ignore state_referenced_locally
	let keyboardShortcuts = $state(props.keyboardShortcuts)

	// svelte-ignore state_referenced_locally
	let quality = $state(props.quality)

	// svelte-ignore state_referenced_locally
	let cellularQuality = $state(props.cellularQuality)

	// svelte-ignore state_referenced_locally
	let minimumQuality = $state(props.minimumQuality)

	// svelte-ignore state_referenced_locally
	let showDislikes = $state(props.showDislikes)

	// svelte-ignore state_referenced_locally
	let sponsorblock = $state(props.sponsorblock)

	// svelte-ignore state_referenced_locally
	let sponsorblockSegmentsOnHover = $state(props.sponsorblockSegmentsOnHover)

	// svelte-ignore state_referenced_locally
	let sponsorblockCategories = $state(props.sponsorblockCategories)

	// svelte-ignore state_referenced_locally
	let dearrowTitles = $state(props.dearrowTitles)

	/* What the server has, to tell when a save changes it. */
	// svelte-ignore state_referenced_locally
	let savedDearrowTitles = props.dearrowTitles

	// svelte-ignore state_referenced_locally
	let dearrowThumbnails = $state(props.dearrowThumbnails)

	// svelte-ignore state_referenced_locally
	let dearrowCasual = $state(props.dearrowCasual)

	// svelte-ignore state_referenced_locally
	let message = $state(props.saved ? 'Changes saved.' : '')

	let failed = $state(false)

	let saving = $state(false)

	/* 5 to 60 seconds in steps of 5. */
	// svelte-ignore state_referenced_locally
	const seekStops = Array.from({ length: 12 }, (_, index) =>
		formatSeconds((index + 1) * 5, props.locale),
	)

	/* The slider reads high quality on the left, so its index counts from the end. */
	const minimumStops = MINIMUM_QUALITIES.toReversed().map((value) => qualityLabel(value))

	const minimumIndex = $derived(
		MINIMUM_QUALITIES.length - 1 - MINIMUM_QUALITIES.indexOf(minimumQuality),
	)

	function optionLabel(option: QualityPreference) {
		const badge = qualityBadge(option)

		return `${qualityLabel(option)}${badge ? ` [${badge}]` : ''}`
	}

	/* The SponsorBlock choices, two fields per category; absent when the instance has the feature off. */
	function sponsorblockFields() {
		if (!props.sponsorblockAvailable) {
			return {}
		}

		const choices = Object.entries(sponsorblockCategories)

		/* Booleans post as 'true' | 'false' like the other switches, so an unchecked box is sent too. */
		return {
			sponsorblock: `${sponsorblock}`,
			sponsorblockSegmentsOnHover: `${sponsorblockSegmentsOnHover}`,
			...Object.fromEntries(
				choices.flatMap(([category, { segment, button }]) => [
					[`sponsorblock_${category}_segment`, `${segment}`],
					[`sponsorblock_${category}_button`, `${button}`],
				]),
			),
		}
	}

	async function submit(event: SubmitEvent) {
		event.preventDefault()
		saving = true
		failed = false
		message = 'Saving…'

		try {
			await savePreferences({
				playbackDiagnostics,
				seekStep,
				keyboardShortcuts,
				quality,
				cellularQuality,
				minimumQuality,
				/* Absent when the instance has no dislike source, so a hidden switch never saves. */
				...(props.dislikesAvailable && { showDislikes }),
				...sponsorblockFields(),
				/* Like `showDislikes`: a switch the page doesn't show never saves. */
				...(props.dearrowAvailable && { dearrowTitles, dearrowCasual }),
				...(props.dearrowAvailable && props.dearrowThumbnailsAvailable && { dearrowThumbnails }),
			})

			if (dearrowTitles !== savedDearrowTitles) {
				savedDearrowTitles = dearrowTitles
				announceTitlesChange()
			}

			message = 'Changes saved.'
		} catch (error) {
			failed = true
			message = error instanceof Error ? error.message : 'Could not save your changes'
		} finally {
			saving = false
		}
	}
</script>

<section aria-label="Player" class="flex max-w-xl flex-col gap-4">
	<form method="post" action="/account/player" onsubmit={submit} class="flex flex-col gap-5">
		<div class="flex flex-col gap-1.5">
			<input type="hidden" name="playbackDiagnostics" value="false" />
			<Checkbox
				name="playbackDiagnostics"
				value="true"
				bind:checked={playbackDiagnostics}
				disabled={saving}
			>
				Send playback diagnostics
			</Checkbox>
			<p class="text-field-note text-muted-foreground">
				Sends stall and streaming events to this server to help debug playback. No video URLs or
				tokens.
			</p>
		</div>
		<div class="flex flex-col gap-1.5">
			<Slider
				label="Arrow key skip"
				disabled={saving}
				stops={seekStops}
				min={0}
				max={seekStops.length - 1}
				value={seekStep / 5 - 1}
				onValueChange={(index) => (seekStep = (index + 1) * 5)}
				class="noscript:hidden"
			/>
			<input type="hidden" name="seekStep" value={seekStep} />
			<noscript>
				<label for="seekStep" class="text-label">Arrow key skip</label>
				<Select id="seekStep" name="seekStep" value={String(seekStep)}>
					{#each seekStops as stop, index (stop)}
						<option value={String((index + 1) * 5)}>{stop}</option>
					{/each}
				</Select>
			</noscript>
			<p class="text-field-note text-muted-foreground">
				How far the left and right arrow keys jump back or forward in a video.
			</p>
		</div>
		<div class="flex flex-col gap-1.5">
			<input type="hidden" name="keyboardShortcuts" value="false" />
			<Checkbox
				name="keyboardShortcuts"
				value="true"
				bind:checked={keyboardShortcuts}
				disabled={saving}
			>
				Keyboard shortcuts
			</Checkbox>
			<p class="text-field-note text-muted-foreground">
				Letter, number and punctuation keys control the player on the watch page. With this off,
				Space, Esc, Home, End and the arrow keys still do.
			</p>
		</div>
		<div class="flex flex-col gap-1.5">
			<label for="quality" class="text-label">Preferred quality</label>
			<Select id="quality" name="quality" disabled={saving} bind:value={quality}>
				{#each QUALITY_PREFERENCES as option (option)}
					<option value={option}>{optionLabel(option)}</option>
				{/each}
			</Select>
		</div>
		<div class="flex flex-col gap-1.5">
			<label for="cellularQuality" class="text-label">Preferred quality on cellular</label>
			<Select
				id="cellularQuality"
				name="cellularQuality"
				disabled={saving}
				bind:value={cellularQuality}
			>
				{#each QUALITY_PREFERENCES as option (option)}
					<option value={option}>{optionLabel(option)}</option>
				{/each}
			</Select>
		</div>
		<Slider
			label="Minimum offered quality"
			disabled={saving}
			stops={minimumStops}
			min={0}
			max={minimumStops.length - 1}
			value={minimumIndex}
			onValueChange={(index) =>
				(minimumQuality =
					MINIMUM_QUALITIES[MINIMUM_QUALITIES.length - 1 - index] ?? minimumQuality)}
			class="noscript:hidden"
		/>
		<input type="hidden" name="minimumQuality" value={minimumQuality} />
		<noscript>
			<div class="flex flex-col gap-1.5">
				<label for="minimumQuality" class="text-label">Minimum offered quality</label>
				<Select id="minimumQuality" name="minimumQuality" value={minimumQuality}>
					{#each MINIMUM_QUALITIES as option (option)}
						<option value={option}>{qualityLabel(option)}</option>
					{/each}
				</Select>
			</div>
		</noscript>
		{#if props.dislikesAvailable}
			<div class="flex flex-col gap-1.5">
				<input type="hidden" name="showDislikes" value="false" />
				<Checkbox name="showDislikes" value="true" bind:checked={showDislikes} disabled={saving}>
					Show dislikes
				</Checkbox>
				<p class="text-field-note text-muted-foreground">
					Shows the dislike count next to the dislike button. Counts are estimates from
					<a
						href="https://returnyoutubedislike.com"
						class="font-medium text-foreground hover:text-muted-foreground"
						rel="noopener noreferrer"
					>
						Return YouTube Dislike
					</a>.
				</p>
			</div>
		{/if}
		{#if props.sponsorblockAvailable}
			<SponsorBlockSettings
				bind:enabled={sponsorblock}
				bind:segmentsOnHover={sponsorblockSegmentsOnHover}
				bind:categories={sponsorblockCategories}
				disabled={saving}
			/>
		{/if}
		{#if props.dearrowAvailable}
			<DeArrowSettings
				bind:titles={dearrowTitles}
				bind:thumbnails={dearrowThumbnails}
				bind:casual={dearrowCasual}
				thumbnailsAvailable={props.dearrowThumbnailsAvailable}
				disabled={saving}
			/>
		{/if}
		<div class="flex flex-wrap items-center gap-3">
			<Button type="submit" disabled={saving}>Save player settings</Button>
			<p
				role="status"
				aria-live="polite"
				class="text-body data-failed:text-destructive"
				data-failed={failed || undefined}
			>
				{message}
			</p>
		</div>
	</form>
</section>
