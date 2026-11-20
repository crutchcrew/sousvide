import type { AstroComponentFactory } from 'astro/runtime/server/index.js'
import type { Component } from 'svelte'

import StoryFrame from './story-frame.astro'

type AstroComponent<Props> = (props: Props) => ReturnType<AstroComponentFactory>

// A slot renders an Astro component or a Svelte one, such as a Lucide icon
type SlotComponent = AstroComponent<never> | Component<never>

/* An HTML string, a component, or a component with its props. */
type StorySlotItem = string | SlotComponent | { component: SlotComponent; props?: object }

/* One item, or several rendered in order. */
type StorySlot = StorySlotItem | StorySlotItem[]

interface Decorator {
	component: SlotComponent
	props?: object
}

interface StoryOptions<Props> {
	title?: string
	description?: string
	args?: Props
	/* Keyed by slot name; `default` fills the default slot. */
	slots?: Record<string, StorySlot>
	/* Wrap the component inside the frame, outermost first. */
	decorators?: Decorator[]
}

interface Story<Props> {
	args: Props | undefined
	slots: Record<string, StorySlot> | undefined
	decorators: Decorator[]
}

interface Stories<Props> {
	meta: { component: AstroComponent<Props> }
	story: (options: StoryOptions<Props>) => Story<Props>
}

/*
 * Astrobook reads only `args`, `slots` and `decorators` from a story and has no global decorators, so
 * every story goes through `story()`, which wraps it in the frame with its title and description.
 */
export function defineStories<Props>(component: AstroComponent<Props>): Stories<Props> {
	return {
		meta: { component },
		story: ({ title, description, args, slots, decorators = [] }) => ({
			args,
			slots,
			decorators: [{ component: StoryFrame, props: { title, description } }, ...decorators],
		}),
	}
}
