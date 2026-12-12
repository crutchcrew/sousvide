import { buildLlmsFullTxt } from '@sousvide/website/llms'
import type { APIContext } from 'astro'

import { docPages, llmsOptions, toLlmsPage } from '#/features/docs/server'
import { docsDenial } from '#/server/docs-access'
import { route } from '#/server/http'
import { clientUrl } from '#/server/public-url'

export const GET = route.public(async ({ request, url, locals }: APIContext) => {
	const denial = docsDenial({ request, url, user: locals.user })

	if (denial !== null) {
		return denial
	}

	const pages = await docPages()
	const options = llmsOptions(clientUrl(request))

	return new Response(
		buildLlmsFullTxt(
			pages.map((page) => toLlmsPage(page)),
			options,
		),
		{ headers: { 'Content-Type': 'text/plain; charset=utf-8' } },
	)
})
