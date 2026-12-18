<script lang="ts">
	import {
		ClosedCaptionIcon,
		FullscreenIcon,
		GaugeIcon,
		HdIcon,
		LanguagesIcon,
		LightbulbIcon,
		MaximizeIcon,
		NetworkIcon,
		Repeat1Icon,
		SettingsIcon,
	} from '@lucide/svelte'
	import { qualityLabel, sameQuality, type QualitySelection } from '@sousvide/player/engine/quality'
	import {
		Menu,
		MenuCheckboxItem,
		MenuContent,
		MenuItem,
		MenuRadioItem,
		MenuSeparator,
		MenuSub,
		MenuTrigger,
	} from '@sousvide/ui/menu'
	import { Slider } from '@sousvide/ui/slider'
	import type { Component } from 'svelte'
	import { MediaQuery } from 'svelte/reactivity'

	import { getPlayerContext } from '../player.state'
	import QualityBadge from './quality-badge.svelte'

	/* Kit rows: 8px radius, 10px inset (the menu sets the height: 36px in the popover, 44px in the sheet); icons 18px and muted. */
	const row = 'rounded-lg px-2.5'

	const rowIcon = 'size-[18px] text-muted-foreground'

	const SPEEDS = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2]

	const player = getPlayerContext()

	/* `anchor` pins the panel to the player's edge (the canvas puts it 12px in, 10px above the bar) instead of the gear. */
	let { open = $bindable(false), anchor }: { open?: boolean; anchor?: HTMLElement | null } =
		$props()

	/* A narrow touch screen gets a bottom sheet, since the popover would shrink to the picture's height. A phone turned
	 * sideways is wide but short, so there the sheet follows into fullscreen, where the popover has even less room. */
	const narrowTouch = new MediaQuery('(max-width: 639px) and (pointer: coarse)')

	const shortTouch = new MediaQuery('(max-height: 639px) and (pointer: coarse)')

	const layout = $derived(
		narrowTouch.current || ((player.fullscreen || player.inPageFullscreen) && shortTouch.current)
			? 'sheet'
			: 'popover',
	)

	// oxlint-disable-next-line eslint/func-style
	const speedLabel = (r: number) => (r === 1 ? 'Normal' : `${r}x`)

	const languageNames = new Intl.DisplayNames(undefined, { type: 'language' })

	// oxlint-disable-next-line eslint/func-style
	const languageLabel = (l: string) => {
		try {
			return languageNames.of(l) ?? l
		} catch {
			return l
		}
	}

	// Hint labels shown on root menu items
	const qualityHint = $derived(
		player.selectedQuality === null ? 'Auto' : qualityLabel(player.selectedQuality),
	)

	// Like Shaka UI's current-quality mark: the height actually playing, Auto included.
	const playingHeight = $derived(player.qualityLevels.find((level) => level.active)?.height ?? null)

	const speedHint = $derived(speedLabel(player.playbackRate))

	// Slider stops: the levels ascending (the engine sorts them), then Auto at the right end.
	const qualityStops = $derived<(QualitySelection | null)[]>([...player.qualityLevels, null])

	const qualityIndex = $derived.by(() => {
		const selected = player.selectedQuality

		const index = qualityStops.findIndex((stop) =>
			stop === null ? selected === null : selected !== null && sameQuality(stop, selected),
		)

		return Math.max(0, index)
	})

	const qualityStopLabels = $derived(
		qualityStops.map((stop) => (stop ? qualityLabel(stop) : 'Auto')),
	)

	const speedIndex = $derived(Math.max(0, SPEEDS.indexOf(player.playbackRate)))

	const captionsHint = $derived(
		player.textTracks.find((t) => t.id === player.activeTextTrack)?.label ?? 'Off',
	)

	const audioHint = $derived.by(() => {
		const active = player.audioLanguages.find((e) => e.active)

		return active ? languageLabel(active.language) : ''
	})
</script>

{#snippet sliderRow(
	Icon: Component,
	label: string,
	hint: string,
	index: number,
	stops: string[],
	onChange: (index: number) => void,
)}
	<div class="flex flex-col gap-2 px-2.5 py-2 text-body">
		<Slider
			value={index}
			max={stops.length - 1}
			{stops}
			{label}
			valueText={hint}
			stopTips
			onValueChange={onChange}
		>
			{#snippet icon()}<Icon />{/snippet}
		</Slider>
	</div>
{/snippet}

<!-- A click on the video with the settings open only closes them, without also pausing it. -->
<Menu bind:open swallowOutsideClick>
	<MenuTrigger>
		{#snippet child({ props })}
			<button
				{...props}
				type="button"
				aria-label="Settings"
				class="relative inline-flex size-9 items-center justify-center rounded-full outline-none hover:bg-on-media/15 focus-visible:ring-2 focus-visible:ring-on-media pointer-coarse:before:absolute pointer-coarse:before:-inset-1"
			>
				<SettingsIcon class="size-5" />
				<QualityBadge height={playingHeight} />
			</button>
		{/snippet}
	</MenuTrigger>
	<!-- The menu sits over the video, so it is always dark, whatever the page's scheme. -->
	<MenuContent
		side="top"
		align="end"
		sideOffset={anchor ? 10 : 4}
		{anchor}
		label="Settings"
		{layout}
		class={[
			'text-foreground scheme-dark',
			layout === 'popover' &&
				'max-h-[min(var(--max-h),var(--menu-cap,100vh))] w-80 max-w-[calc(100vw-1rem)] rounded-xl p-1.5',
		]}
		contentClass="flex flex-col gap-0.5"
	>
		{@render sliderRow(HdIcon, 'Quality', qualityHint, qualityIndex, qualityStopLabels, (i) =>
			player.setQuality(qualityStops[i] ?? null),
		)}
		{@render sliderRow(
			GaugeIcon,
			'Playback speed',
			speedHint,
			speedIndex,
			SPEEDS.map(speedLabel),
			(i) => player.setSpeed(SPEEDS[i] ?? 1),
		)}
		<MenuSeparator />

		{#if player.sources.length > 1}
			<MenuSub class={row} hint={player.protocol?.toUpperCase()} title="Stream">
				{#snippet label()}<NetworkIcon class={rowIcon} />Stream{/snippet}
				{#each player.sources as source (source)}
					<MenuRadioItem
						class={row}
						checked={player.protocol === source}
						onSelect={() => player.setProtocol(source)}
					>
						{source.toUpperCase()}
					</MenuRadioItem>
				{/each}
			</MenuSub>
		{/if}

		{#if player.textTracks.length > 0}
			<MenuSub class={row} hint={captionsHint} title="Captions">
				{#snippet label()}<ClosedCaptionIcon class={rowIcon} />Captions{/snippet}
				<MenuRadioItem
					checked={player.activeTextTrack === null}
					onSelect={() => player.setTextTrack(null)}
				>
					Off
				</MenuRadioItem>
				{#each player.textTracks as track (track.id)}
					<MenuRadioItem
						class={row}
						checked={player.activeTextTrack === track.id}
						onSelect={() => player.setTextTrack(track.id)}
					>
						{track.label}
					</MenuRadioItem>
				{/each}
			</MenuSub>
		{/if}

		{#if player.audioLanguages.length > 1}
			<MenuSub class={row} hint={audioHint} title="Audio language">
				{#snippet label()}<LanguagesIcon class={rowIcon} />Audio language{/snippet}
				{#each player.audioLanguages as entry (entry.language)}
					<MenuRadioItem
						class={row}
						checked={entry.active}
						onSelect={() => player.setAudioLanguage(entry.language)}
					>
						{languageLabel(entry.language)}
					</MenuRadioItem>
				{/each}
			</MenuSub>
		{/if}

		{#if player.hasAmbient}
			<MenuCheckboxItem
				class={[row, 'hidden dark:flex']}
				bind:checked={() => player.ambientLight, (v) => player.setAmbientLight(v)}
			>
				<LightbulbIcon class={rowIcon} />Ambient light
			</MenuCheckboxItem>
		{/if}

		{#if !player.live && !player.station}
			<MenuCheckboxItem class={row} bind:checked={() => player.loop, (v) => player.setLoop(v)}>
				<Repeat1Icon class={rowIcon} />Loop
			</MenuCheckboxItem>
		{/if}

		{#if player.fullscreenRow === 'native'}
			<!-- Apple's own player: fills the screen and hides Safari's toolbar (a standalone app has none), but not these controls. -->
			<MenuItem class={row} onSelect={() => player.nativeFullscreen()}>
				<MaximizeIcon class={rowIcon} />Native fullscreen
			</MenuItem>
		{:else if player.fullscreenRow === 'in-page' && !player.inPageFullscreen}
			<!-- Keeps these controls, so segments can be skipped and settings changed; Safari's toolbars stay. -->
			<MenuItem class={row} onSelect={() => player.enterInPageFullscreen()}>
				<FullscreenIcon class={rowIcon} />Fullscreen with controls
			</MenuItem>
		{/if}
	</MenuContent>
</Menu>
