import { z } from 'astro/zod'

/*
 * Frontmatter of every docs page, shared by the website's and the app's content collections.
 * Astro content collections take a Zod schema, so this is the one place it is written down.
 */
export const frontmatterSchema = z.strictObject({
	title: z.string().trim().min(1),
	/* A shorter name for the sidebar, the pager and search results; the title stays the heading and the meta title. */
	sidebarLabel: z.string().trim().min(1).max(24).optional(),
	/* One sentence: it is the meta description, the search summary and the llms.txt line. */
	description: z
		.string()
		.trim()
		.min(1)
		.max(200)
		// Chinese and Japanese end a sentence with a full-width mark and no space after it.
		.refine((text) => /[.!?。！？]$/u.test(text) && !/[.!?]\s+\S|[。！？]./u.test(text), {
			error: 'The description must be a single sentence ending in a full stop.',
		}),
})

export type Frontmatter = z.infer<typeof frontmatterSchema>
