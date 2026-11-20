import { buildSearchIndex } from '@sousvide/website/search'
import type { APIContext } from 'astro'

import { docPages, toSearchPage } from '#/features/docs/server'
import { docsDenial } from '#/server/docs-access'
import { route } from '#/server/http'

/* The index the search dialog loads. */
export const GET = route.public(async ({ request, url, locals }: APIContext) => {
	const denial = docsDenial({ request, url, user: locals.user })

	if (denial !== null) {
		return denial
	}

	const pages = await docPages()

	return Response.json(buildSearchIndex(pages.map((page) => toSearchPage(page))))
})
