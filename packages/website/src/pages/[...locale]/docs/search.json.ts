import type { GetStaticPaths } from 'astro'

import { LOCALES, type Locale } from '#/i18n/locales'
import { buildSearchIndex } from '#/search'

import { docPages, toSearchPage } from '../../../lib/docs'
import { localeParam } from '../../../lib/locale-paths'

/* The index the search dialog loads: `/docs/search.json` and `/de/docs/search.json`. */
export const getStaticPaths = (() =>
	LOCALES.map((locale) => ({
		params: { locale: localeParam(locale) },
		props: { locale },
	}))) satisfies GetStaticPaths

interface Props {
	locale: Locale
}

export async function GET({ props }: { props: Props }): Promise<Response> {
	const pages = await docPages(props.locale)

	const index = buildSearchIndex(
		pages.map((page) => toSearchPage(page)),
		props.locale,
	)

	return Response.json(index)
}
