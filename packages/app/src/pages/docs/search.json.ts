import { buildSearchIndex } from '@sousvide/website/search'
import type { APIContext } from 'astro'

import { docsLocale } from '#/features/docs/pages'
import { docPages, toSearchPage } from '#/features/docs/server'
import { docsDenial } from '#/server/docs-access'
import { route } from '#/server/http'
import { getLocale } from '#/server/i18n/paraglide/runtime'

/* The index the search dialog loads, in the language of the request, so no cache may keep it for another. */
export const GET = route.public(
	async ({ request, url, locals }: APIContext) => {
		const denial = docsDenial({ request, url, user: locals.user })

		if (denial !== null) {
			return denial
		}

		const locale = docsLocale(getLocale())
		const pages = await docPages(locale)

		return Response.json(
			buildSearchIndex(
				pages.map((page) => toSearchPage(page)),
				locale,
			),
		)
	},
	{ noStore: true },
)
