import { AudioLinesIcon, Clock4Icon, RadioIcon, UserRoundPlusIcon } from '@lucide/svelte'

import { defineStories } from '../../stories/define-stories'
import MediaCard from '../../stories/media-card.astro'
import SettingsButton from '../../stories/settings-button.astro'
import BadgeExample from './badge.example.astro'

const { meta, story } = defineStories(BadgeExample)

export default meta

export const Default = story({
	title: 'Default',
	description: 'A small rounded rectangle; the label is the slot.',
	args: { color: 'red' },
	slots: { default: 'Default' },
})

export const Pill = story({
	title: 'Pill',
	description: 'The pill shape.',
	args: { variant: 'pill', color: 'white' },
	slots: { default: 'Pill' },
})

export const Live = story({
	title: 'Live',
	description: 'A red pill with an icon marks a live stream.',
	args: { variant: 'pill', color: 'red', class: 'font-semibold uppercase' },
	slots: { default: [{ component: RadioIcon }, 'Live'] },
	decorators: [{ component: MediaCard }],
})

export const Station = story({
	title: 'Station',
	description: 'A red pill with an icon marks a 24/7 station.',
	args: { variant: 'pill', color: 'red', class: 'font-semibold uppercase' },
	slots: { default: [{ component: AudioLinesIcon }, 'Station'] },
	decorators: [{ component: MediaCard }],
})

export const Upcoming = story({
	title: 'Upcoming',
	description: 'A blue pill with a clock marks a scheduled stream.',
	args: { variant: 'pill', color: 'blue', class: 'font-semibold uppercase' },
	slots: { default: [{ component: Clock4Icon }, 'Upcoming'] },
	decorators: [{ component: MediaCard }],
})

export const Premiere = story({
	title: 'Premiere',
	description: 'A blue rectangle sits bottom-left on a premiere.',
	args: { color: 'blue', class: 'font-semibold' },
	slots: { default: 'Premiere' },
	decorators: [{ component: MediaCard, props: { position: 'bottom-left' } }],
})

export const New = story({
	title: 'New',
	description: 'A white rectangle sits top-left on a new video.',
	args: { color: 'white', class: 'font-semibold uppercase shadow-xs' },
	slots: { default: 'New' },
	decorators: [{ component: MediaCard, props: { position: 'top-left' } }],
})

export const MembersOnly = story({
	title: 'Members only',
	description: 'A green pill with an icon marks a video for channel members.',
	args: { variant: 'pill', color: 'green', class: 'font-semibold' },
	slots: { default: [{ component: UserRoundPlusIcon }, 'Members only'] },
	decorators: [{ component: MediaCard }],
})

export const Count = story({
	title: 'Count',
	description: 'A red circle with a number, as the Live count in the sidebar and on the Live page.',
	args: { variant: 'count', color: 'red', size: 'lg', class: 'font-semibold' },
	slots: { default: '3' },
})

export const Duration = story({
	title: 'Duration',
	description: 'Black is the default fill, for the length over a thumbnail.',
	args: { variant: 'pill', color: 'black', class: 'tabular-nums' },
	slots: { default: '20:00' },
	decorators: [{ component: MediaCard }],
})

export const Quality = story({
	title: 'Quality',
	description: 'A small white pill sits on the player settings icon.',
	args: { variant: 'pill', size: 'sm', color: 'white', class: 'font-semibold' },
	slots: { default: '4K' },
	decorators: [{ component: SettingsButton }],
})
