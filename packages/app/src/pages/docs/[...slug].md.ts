import { LANGUAGE_TAGS } from '@sousvide/website/i18n/locales'
import { buildPageMarkdown } from '@sousvide/website/llms'
import type { APIContext } from 'astro'

import { docsLocale } from '#/features/docs/pages'
import { docPages, llmsOptions, toLlmsPage } from '#/features/docs/server'
import { docsDenial } from '#/server/docs-access'
import { route } from '#/server/http'
import { getLocale } from '#/server/i18n/paraglide/runtime'

/* `/docs/<slug>.md`: the page's Markdown with links made absolute. The docs root is `/docs/index.md`. Like the page, it is in the language of the request, so no cache may keep it for another. */
export const GET = route.public(
	async ({ params, request, url, locals }: APIContext) => {
		const denial = docsDenial({ request, url, user: locals.user })

		if (denial !== null) {
			return denial
		}

		const pages = await docPages(docsLocale(getLocale()))
		const page = pages.find((candidate) => candidate.slug === params.slug)

		if (page === undefined) {
			return new Response(null, { status: 404 })
		}

		return new Response(buildPageMarkdown(toLlmsPage(page), llmsOptions(url)), {
			headers: {
				'Content-Type': 'text/markdown; charset=utf-8',
				'Content-Language': LANGUAGE_TAGS[page.contentLocale],
			},
		})
	},
	{ noStore: true },
)
