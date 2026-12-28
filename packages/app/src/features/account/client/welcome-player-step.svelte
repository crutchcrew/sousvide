<!--
  Step 4: the few playback defaults that matter first. The rest, and autoplay's home on the player, stay in Settings.
  The fields are plain form controls the server reads on post. The slider needs script to move, so
  without it a native select offers the same choice.
-->
<script lang="ts">
	import { Checkbox } from '@sousvide/ui/checkbox'
	import { formatSeconds, formatUnit } from '@sousvide/ui/format'
	import { Select } from '@sousvide/ui/select'
	import { Slider } from '@sousvide/ui/slider'

	import { QUALITY_PREFERENCES } from '#/lib/quality-preferences'

	interface Props {
		quality: string
		seekStep: number
		sponsorblock: boolean
		/** The instance has SponsorBlock turned on; without it the choice is not offered. */
		sponsorblockAvailable: boolean
		/** The page's language, for the length of a skip. */
		locale: string
	}

	let {
		quality,
		seekStep: initialSeekStep,
		sponsorblock,
		sponsorblockAvailable,
		locale,
	}: Props = $props()

	// svelte-ignore state_referenced_locally
	let seekStep = $state(initialSeekStep)

	const id = $props.id()

	/* 5 to 60 seconds in steps of 5, as the stops of one slider. */
	// svelte-ignore state_referenced_locally
	const seekStops = Array.from({ length: 12 }, (_, index) => formatSeconds((index + 1) * 5, locale))

	const BADGES = { '1080p': 'HD', '1440p': '2K', '2160p': '4K' }

	function qualityOption(option: string): string {
		if (option === 'auto') {
			return 'Auto (adapts to your connection)'
		}

		const label = option === 'max' ? 'Max' : option
		const badge = Object.entries(BADGES).find(([key]) => key === option)?.[1]

		return badge === undefined ? label : `${label} [${badge}]`
	}
</script>

<div class="flex flex-col gap-1.5">
	<label for="{id}-quality" class="text-label">Preferred quality</label>
	<Select id="{id}-quality" name="quality" value={quality}>
		{#each QUALITY_PREFERENCES as option (option)}
			<option value={option}>{qualityOption(option)}</option>
		{/each}
	</Select>
</div>
<div class="flex flex-col gap-1.5">
	<Slider
		label="Arrow-key skip"
		stops={seekStops}
		min={0}
		max={seekStops.length - 1}
		value={seekStep / 5 - 1}
		valueText={formatUnit(seekStep, 'second', locale)}
		onValueChange={(index) => (seekStep = (index + 1) * 5)}
	/>
	<input type="hidden" name="seekStep" value={seekStep} />
	<noscript>
		<label for="{id}-seek" class="text-label">Arrow-key skip (no script)</label>
		<Select id="{id}-seek" name="seekStep" value={String(seekStep)}>
			{#each seekStops as stop, index (stop)}
				<option value={String((index + 1) * 5)}>{stop}</option>
			{/each}
		</Select>
	</noscript>
	<p class="m-0 text-field-note text-muted-foreground">
		How far the left and right arrow keys jump in a video.
	</p>
</div>
{#if sponsorblockAvailable}
	<Checkbox name="sponsorblock" checked={sponsorblock}>
		Skip sponsor segments with SponsorBlock
	</Checkbox>
{/if}
<p class="m-0 text-field-note text-muted-foreground">
	More playback options{sponsorblockAvailable ? ' and SponsorBlock categories' : ''} are in Settings →
	Player.
</p>
