<script lang="ts">
	import { BookmarkIcon, GaugeIcon } from '@lucide/svelte'
	import type { ComponentProps } from 'svelte'

	import { Button } from '../button'
	import { TrashIcon } from '../trash-icon'
	import MenuCheckboxItem from './menu-checkbox-item.svelte'
	import MenuContent from './menu-content.svelte'
	import MenuItem from './menu-item.svelte'
	import MenuRadioItem from './menu-radio-item.svelte'
	import MenuSeparator from './menu-separator.svelte'
	import MenuSub from './menu-sub.svelte'
	import MenuTrigger from './menu-trigger.svelte'
	import Menu from './menu.svelte'

	type Props = Pick<ComponentProps<typeof MenuContent>, 'label' | 'layout'>

	let { label = 'Example actions', layout }: Props = $props()

	let notifications = $state(true)

	let quality = $state('Auto')

	let action = $state('No action yet')
</script>

<div class="space-y-4">
	<Menu>
		<MenuTrigger>
			{#snippet child({ props })}<Button {...props} variant="outline">Open menu</Button>{/snippet}
		</MenuTrigger>
		<MenuContent {label} {layout}>
			<MenuItem onSelect={() => (action = 'Saved')}>
				{#snippet icon()}<BookmarkIcon />{/snippet}
				Save to Watch later
			</MenuItem>
			<MenuItem value="1.25×">
				{#snippet icon()}<GaugeIcon />{/snippet}
				Playback speed
			</MenuItem>
			<MenuItem href="#menu-target">Link item</MenuItem>
			<MenuItem disabled>Unavailable</MenuItem>
			<MenuSeparator />
			<MenuCheckboxItem bind:checked={notifications}>Notifications</MenuCheckboxItem>
			<MenuSub label="Quality" title="Quality" hint={quality}>
				{#each ['Auto', '720p', '1080p'] as option (option)}<MenuRadioItem
						checked={quality === option}
						onSelect={() => (quality = option)}
					>
						{option}
					</MenuRadioItem>{/each}
			</MenuSub>
			<MenuSeparator />
			<MenuItem variant="destructive" onSelect={() => (action = 'Deleted')}>
				<TrashIcon />Delete
			</MenuItem>
		</MenuContent>
	</Menu>
	<p id="menu-target" role="status" class="text-body text-muted-foreground">
		{action} · Notifications {notifications ? 'on' : 'off'} · {quality}
	</p>
</div>
