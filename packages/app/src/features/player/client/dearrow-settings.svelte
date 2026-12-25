<!--
  The DeArrow block of the Player tab: voted titles, voted thumbnails, and casual mode.
  Each box posts a hidden 'false' before its 'true', so the form post without script sends an unchecked box too.
-->
<script lang="ts">
	import { Checkbox } from '@sousvide/ui/checkbox'

	interface Props {
		titles: boolean
		thumbnails: boolean
		casual: boolean
		/** The instance has a thumbnail server (`SOUSVIDE_DEARROW_THUMBNAIL_URL` is not empty). */
		thumbnailsAvailable: boolean
		disabled?: boolean
	}

	let {
		titles = $bindable(),
		thumbnails = $bindable(),
		casual = $bindable(),
		thumbnailsAvailable,
		disabled = false,
	}: Props = $props()
</script>

<section aria-labelledby="dearrow-heading" class="flex flex-col gap-4 border-t border-border pt-5">
	<div class="flex flex-col gap-1">
		<h2 id="dearrow-heading" class="text-body-lg font-medium">DeArrow</h2>
		<p class="text-body text-muted-foreground">
			Replace clickbait with what DeArrow users voted for. The server looks votes up with a short
			hash prefix of the video ID.
		</p>
	</div>
	<div class="flex flex-col gap-3">
		<input type="hidden" name="dearrowTitles" value="false" />
		<Checkbox name="dearrowTitles" value="true" bind:checked={titles} {disabled}>
			Use DeArrow titles
		</Checkbox>
		{#if thumbnailsAvailable}
			<input type="hidden" name="dearrowThumbnails" value="false" />
			<Checkbox name="dearrowThumbnails" value="true" bind:checked={thumbnails} {disabled}>
				Use DeArrow thumbnails
			</Checkbox>
		{/if}
		<div class="flex flex-col gap-1.5">
			<input type="hidden" name="dearrowCasual" value="false" />
			<Checkbox name="dearrowCasual" value="true" bind:checked={casual} {disabled}>
				Casual mode
			</Checkbox>
			<p class="text-field-note text-muted-foreground">
				Keeps an original that voters found fine, clever or funny.
			</p>
		</div>
	</div>
	<p class="text-field-note text-muted-foreground">
		Uses DeArrow data from
		<a
			href="https://dearrow.ajay.app/"
			class="font-medium text-foreground hover:text-muted-foreground"
			rel="noopener noreferrer"
		>
			https://dearrow.ajay.app/
		</a>, licensed CC BY-NC-SA 4.0.
	</p>
</section>
