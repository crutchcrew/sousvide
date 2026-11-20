import { defineStories } from '../../stories/define-stories'
import ButtonExample from './button.example.astro'

const { meta, story } = defineStories(ButtonExample)

export default meta

export const Primary = story({
	title: 'Primary',
	description: 'The primary button in every size.',
	args: { variants: ['primary'] },
})

export const Secondary = story({
	title: 'Secondary',
	description: 'The secondary button in every size.',
	args: { variants: ['secondary'] },
})

export const Outline = story({
	title: 'Outline',
	description: 'The outline button in every size.',
	args: { variants: ['outline'] },
})

export const Ghost = story({
	title: 'Ghost',
	description: 'The ghost button in every size.',
	args: { variants: ['ghost'] },
})

export const Destructive = story({
	title: 'Destructive',
	description: 'The destructive button in every size.',
	args: { variants: ['destructive'] },
})

export const Link = story({
	title: 'Link',
	description: 'With an href the button renders a link that looks the same.',
	args: { variants: ['outline'], href: '#' },
})

export const Disabled = story({
	title: 'Disabled',
	description:
		'A disabled button, and a disabled link that drops its href and leaves the tab order.',
	args: { variants: ['primary', 'secondary'], disabled: true },
})

export const DisabledLink = story({
	title: 'Disabled link',
	description: 'A disabled link keeps its role but has no href and no tab stop.',
	args: { variants: ['primary'], href: '#', disabled: true },
})

export const IconOnly = story({
	title: 'Icon only',
	description: 'Every variant as a square icon-only button in every size.',
	args: { icon: true, variants: ['primary', 'secondary', 'outline', 'ghost', 'destructive'] },
})
