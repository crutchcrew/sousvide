import { glob } from 'astro/loaders'
import { defineCollection } from 'astro:content'

import { frontmatterSchema } from '#/schema'

/*
 * Every locale lives in one collection, so an entry's id starts with its locale (`en/install/docker`,
 * `de/install/docker`). Pages are Markdown files of this package, read in place.
 */
const docs = defineCollection({
	loader: glob({
		pattern: '**/*.md',
		base: new URL('../content/', import.meta.url),
		// The default id drops a trailing `index`, which would turn `en/index` into `en`.
		generateId: ({ entry }) => entry.replace(/\.md$/u, ''),
	}),
	schema: frontmatterSchema,
})

/*
 * Website-only pages that are not documentation, such as the comparison: one file per locale,
 * `<locale>/<page>.md`. Instances don't bundle them.
 */
const marketing = defineCollection({
	loader: glob({
		pattern: '**/*.md',
		base: new URL('../marketing/', import.meta.url),
		generateId: ({ entry }) => entry.replace(/\.md$/u, ''),
	}),
	schema: frontmatterSchema,
})

export const collections = { docs, marketing }
