<!--
  The SponsorBlock block of the Player tab: a master switch, the seek-bar reveal, and per category whether to draw it and whether to prompt for it.
  Each box posts a hidden 'false' before its 'true', so the form post without script sends an unchecked box too.
-->
<script lang="ts">
	import { Checkbox } from '@sousvide/ui/checkbox'
	import { onMount } from 'svelte'

	import {
		SPONSORBLOCK_CATEGORIES,
		SPONSORBLOCK_CATEGORY_INFO,
		type SponsorBlockPreferences,
	} from '#/lib/sponsorblock'

	interface Props {
		enabled: boolean
		/** Keep segments off the seek bar until it is hovered, focused or dragged. */
		segmentsOnHover: boolean
		categories: SponsorBlockPreferences
		disabled?: boolean
	}

	let {
		enabled = $bindable(),
		segmentsOnHover = $bindable(),
		categories = $bindable(),
		disabled = false,
	}: Props = $props()

	let mounted = $state(false)

	onMount(() => {
		mounted = true
	})

	/*
	 * The choices under the master switch follow it only with script. Without script they render
	 * enabled: a disabled box posts nothing, and the switch can't unlock them before the post.
	 */
	const locked = $derived(disabled || (mounted && !enabled))
</script>

<section
	aria-labelledby="sponsorblock-heading"
	class="flex flex-col gap-4 border-t border-border pt-5"
>
	<div class="flex flex-col gap-1">
		<h2 id="sponsorblock-heading" class="text-body-lg font-medium">SponsorBlock</h2>
		<p class="text-body text-muted-foreground">
			Mark and skip parts of a video that viewers have flagged, such as sponsor reads and intros.
			The server looks segments up with a short hash prefix of the video ID. Nothing is sent back.
		</p>
	</div>
	<div class="flex flex-col gap-3">
		<input type="hidden" name="sponsorblock" value="false" />
		<Checkbox name="sponsorblock" value="true" bind:checked={enabled} {disabled}>
			Use SponsorBlock segments
		</Checkbox>
		<input type="hidden" name="sponsorblockSegmentsOnHover" value="false" />
		<Checkbox
			name="sponsorblockSegmentsOnHover"
			value="true"
			bind:checked={segmentsOnHover}
			disabled={locked}
		>
			Show segments only on hover
		</Checkbox>
	</div>
	<div class="flex flex-col gap-4">
		{#each SPONSORBLOCK_CATEGORIES as category (category)}
			{const info = $derived(SPONSORBLOCK_CATEGORY_INFO[category])}
			<div
				role="group"
				aria-labelledby="sponsorblock-{category}"
				class="grid grid-cols-1 items-center gap-x-4 gap-y-2 tablet:grid-cols-[minmax(0,1fr)_15rem]"
			>
				<div class="flex flex-col gap-0.5">
					<span id="sponsorblock-{category}" class="text-label">{info.label}</span>
					<p class="text-field-note text-muted-foreground">{info.description}</p>
				</div>
				<div class="flex flex-wrap gap-x-5 gap-y-2 tablet:grid tablet:grid-cols-2 tablet:gap-x-4">
					<!-- A whole-video label has no range to draw, so it only offers the button; its cell keeps the button in line with the rows above. -->
					{#if category === 'exclusive_access'}
						<span aria-hidden="true" class="hidden tablet:block"></span>
					{:else}
						<input type="hidden" name="sponsorblock_{category}_segment" value="false" />
						<Checkbox
							name="sponsorblock_{category}_segment"
							value="true"
							bind:checked={categories[category].segment}
							disabled={locked}
						>
							Segment
						</Checkbox>
					{/if}
					<input type="hidden" name="sponsorblock_{category}_button" value="false" />
					<Checkbox
						name="sponsorblock_{category}_button"
						value="true"
						bind:checked={categories[category].button}
						disabled={locked}
					>
						Skip button
					</Checkbox>
				</div>
			</div>
		{/each}
	</div>
	<p class="text-field-note text-muted-foreground">
		Uses SponsorBlock data from
		<a
			href="https://sponsor.ajay.app/"
			class="font-medium text-foreground hover:text-muted-foreground"
			rel="noopener noreferrer"
		>
			https://sponsor.ajay.app/
		</a>, licensed CC BY-NC-SA 4.0.
	</p>
</section>
