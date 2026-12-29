import type { GetStaticPaths } from 'astro'

import type { Locale } from '#/i18n/locales'
import { buildPageMarkdown } from '#/llms'

import { allDocPages, toLlmsPage } from '../../../lib/docs'
import { localeParam } from '../../../lib/locale-paths'
import { llmsOptions } from '../../../lib/site'

/* `/docs/<slug>.md` and `/de/docs/<slug>.md`; the docs root is `/docs/index.md`. */
export const getStaticPaths = (async () => {
	const pages = await allDocPages()

	return pages.map((page) => ({
		params: { locale: localeParam(page.locale), slug: page.slug },
		props: { slug: page.slug, locale: page.locale },
	}))
}) satisfies GetStaticPaths

interface Props {
	slug: string
	locale: Locale
}

export async function GET({ props }: { props: Props }): Promise<Response> {
	const pages = await allDocPages()

	const page = pages.find(
		(candidate) => candidate.slug === props.slug && candidate.locale === props.locale,
	)

	if (!page) {
		return new Response(null, { status: 404 })
	}

	/* Links lead to the pages of the language the Markdown is in: a page that is not translated serves its English source, and its links stay in the English docs. */
	const markdown = buildPageMarkdown(toLlmsPage(page), {
		...llmsOptions,
		locale: page.contentLocale,
	})

	return new Response(markdown, {
		headers: {
			'Content-Type': 'text/markdown; charset=utf-8',
			'Content-Language': page.contentLocale,
		},
	})
}
