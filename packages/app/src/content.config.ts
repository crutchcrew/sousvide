import { frontmatterSchema } from '@sousvide/website/schema'
import { glob } from 'astro/loaders'
import { defineCollection } from 'astro:content'

/*
 * The documentation is the English half of the website package's content, read in place and rendered
 * at build time, so an instance serves the pages of the version it runs. The app is English only.
 */
const docs = defineCollection({
	loader: glob({
		pattern: '**/*.md',
		base: new URL('../../website/content/en/', import.meta.url),
		// The default id drops a trailing `index`, which would turn the docs root into an empty id.
		generateId: ({ entry }) => entry.replace(/\.md$/u, ''),
	}),
	schema: frontmatterSchema,
})

export const collections = { docs }
