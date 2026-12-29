import { defineStories } from '../../stories/define-stories'
import AvatarExample from './avatar.example.astro'

const { meta, story } = defineStories(AvatarExample)

export default meta

export const Fallback = story({
	title: 'Fallback',
	description: 'Without an image, initials sit on a gradient seeded from the name.',
	args: { avatars: [{ name: 'Alice Doe' }] },
})

export const Image = story({
	title: 'Image',
	description: 'The image fades in and the initials out once it loads; they stay if it fails.',
	args: { avatars: [{ name: 'Alice Doe', src: '/avatar-example.webp' }] },
})

export const Link = story({
	title: 'Link',
	description:
		'With an href the avatar is a link labelled with the name, or with `fallbackLabel` without one.',
	args: {
		sizes: ['md'],
		avatars: [
			{ name: 'Alice Doe', href: '#' },
			{ name: 'Alice Doe', href: '#', src: '/avatar-example.webp' },
			{ name: '', href: '#', fallbackLabel: 'Channel' },
		],
	},
})

export const Unicode = story({
	title: 'Unicode',
	description: 'Initials are whole graphemes, so an emoji stays one character.',
	args: { avatars: [{ name: '🦊 Fox' }] },
})

export const Icon = story({
	title: 'Icon',
	description: 'Without a name, a user icon stands in for the initials.',
	args: { avatars: [{ name: '' }] },
})

export const Preview = story({
	title: 'Preview',
	description:
		'For pictures held in the browser before they are saved, and names that change as they are typed. It shares the palette of Avatar and is hidden from assistive technology.',
	args: {
		previews: [
			{ name: 'Alice Doe', src: null, size: 'xl' },
			{ name: 'Alice Doe', src: '/avatar-example.webp', size: 'xl' },
			{ name: 'Alice Doe', src: null, size: 'md' },
			{ name: 'Alice Doe', src: '/avatar-example.webp', size: 'md' },
		],
	},
})

export const ListSizes = story({
	title: 'List sizes',
	description:
		'The 32 and 40 px previews for lists drawn on the client. A seed keeps one color for one person while the name changes.',
	args: {
		previews: [
			{ name: 'Alice Doe', src: null, size: 'xs' },
			{ name: 'Alice Doe', src: null, size: 'sm' },
			{ name: 'Alice Doe', seed: 'UC123|alice', src: null, size: 'sm' },
			{ name: 'Alice Doe', src: '/avatar-example.webp', size: 'sm' },
		],
	},
})
