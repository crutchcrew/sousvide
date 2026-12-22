<!--
  Step 5: what the home feed may recommend, and what the app remembers. Each checkbox, its label and
  its helper are one unit; units sit 14 px apart (2 px gap and 6 px padding above and below), so every
  click target is at least 33 px tall.
-->
<script lang="ts">
	import { Checkbox } from '@sousvide/ui/checkbox'

	import TonalNotice from '#/components/tonal-notice.svelte'

	interface Props {
		recommendLive: boolean
		recommendVods: boolean
		recommendStations: boolean
		watchHistory: boolean
		savePlayerPosition: boolean
	}

	let {
		recommendLive,
		recommendVods,
		recommendStations,
		watchHistory: initialWatchHistory,
		savePlayerPosition,
	}: Props = $props()

	// svelte-ignore state_referenced_locally
	let watchHistory = $state(initialWatchHistory)

	const id = $props.id()

	const unit = 'items-start py-1.5'
</script>

<TonalNotice>
	History and subscriptions stay on this instance and aren’t sent to YouTube. Turning history off
	stops recording new videos; existing history stays until you clear it in Library → History.
</TonalNotice>
<div role="group" aria-labelledby="{id}-recommend" class="flex flex-col gap-0.5">
	<strong id="{id}-recommend" class="mb-1 text-field-note font-semibold">
		Show in recommendations
	</strong>
	<Checkbox class={unit} name="recommendLive" checked={recommendLive}>Live Streams</Checkbox>
	<Checkbox class={unit} name="recommendVods" checked={recommendVods}>
		<span>
			VODs<small class="mt-0.5 block text-field-note font-normal text-muted-foreground">
				Past live streams
			</small>
		</span>
	</Checkbox>
	<Checkbox class={unit} name="recommendStations" checked={recommendStations}>
		<span>
			Stations<small class="mt-0.5 block text-field-note font-normal text-muted-foreground">
				24/7 streams
			</small>
		</span>
	</Checkbox>
	<p class="mt-1 mb-0 text-field-note text-muted-foreground">
		Turning off VODs also keeps them off Home for channels you subscribe to. The Live page still
		lists them.
	</p>
</div>
<div role="group" aria-labelledby="{id}-history" class="mt-2 flex flex-col gap-0.5">
	<strong id="{id}-history" class="mb-1 text-field-note font-semibold">History</strong>
	<Checkbox class={unit} name="watchHistory" bind:checked={watchHistory}>
		<span>
			Watch History<small class="mt-0.5 block text-field-note font-normal text-muted-foreground">
				Allow to store your video watch history
			</small>
		</span>
	</Checkbox>
	<!-- Turned off with history; a disabled box isn't posted, so the server keeps the stored value then. -->
	<Checkbox
		class={unit}
		name="savePlayerPosition"
		checked={savePlayerPosition}
		disabled={!watchHistory}
	>
		<span>
			Video watch progress<small
				class="mt-0.5 block text-field-note font-normal text-muted-foreground"
			>
				Allow to store video playback progress
			</small>
		</span>
	</Checkbox>
</div>
