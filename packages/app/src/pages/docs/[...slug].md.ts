import { buildPageMarkdown } from '@sousvide/website/llms'
import type { APIContext } from 'astro'

import { docPages, llmsOptions, toLlmsPage } from '#/features/docs/server'
import { docsDenial } from '#/server/docs-access'
import { route } from '#/server/http'
import { clientUrl } from '#/server/public-url'

/* `/docs/<slug>.md`: the page's Markdown with links made absolute. The docs root is `/docs/index.md`. */
export const GET = route.public(async ({ params, request, url, locals }: APIContext) => {
	const denial = docsDenial({ request, url, user: locals.user })

	if (denial !== null) {
		return denial
	}

	const pages = await docPages()
	const page = pages.find((candidate) => candidate.slug === params.slug)

	if (page === undefined) {
		return new Response(null, { status: 404 })
	}

	const options = llmsOptions(clientUrl(request))

	return new Response(buildPageMarkdown(toLlmsPage(page), options), {
		headers: { 'Content-Type': 'text/markdown; charset=utf-8', 'Content-Language': 'en' },
	})
})
