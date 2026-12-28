import { frontmatterSchema } from '@sousvide/website/schema'
import { glob } from 'astro/loaders'
import { defineCollection } from 'astro:content'

import { locales } from '../project.inlang/settings.json'
import { docsLocale } from './features/docs/pages'

const languages = new Set(locales.map((tag) => docsLocale(tag)))

/*
 * The documentation is the website package's content, read in place and rendered at build time, so an
 * instance serves the pages of the version it runs. Only the languages with a message catalog are built in:
 * no other can be offered. An entry's id starts with its language (`de/install/docker`).
 */
const docs = defineCollection({
	loader: glob({
		pattern: [...languages].map((locale) => `${locale}/**/*.md`),
		base: new URL('../../website/content/', import.meta.url),
		// The default id drops a trailing `index`, which would turn `en/index` into `en`.
		generateId: ({ entry }) => entry.replace(/\.md$/u, ''),
	}),
	schema: frontmatterSchema,
})

export const collections = { docs }
