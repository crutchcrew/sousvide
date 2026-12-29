import { t } from '#/i18n/index'
import type { Locale } from '#/i18n/locales'
import { docsRoute } from '#/routes'

import { localizedPath } from './locale-paths'

/** Which part of the site a page is, for the header's current link. */
export type SiteSection = 'home' | 'docs' | 'compare'

export interface SiteHeader {
	links: Record<'home' | 'docs' | 'compare' | 'skills' | 'quickStart', string>
	labels: Record<
		| 'home'
		| 'docs'
		| 'compare'
		| 'skills'
		| 'github'
		| 'cta'
		| 'mainNavigation'
		| 'language'
		| 'menu',
		string
	>
}

/*
 * The site header's link targets and text for a locale. The header renders from them, and the 404
 * page, which is built in English, localizes its header in the browser from the same values.
 */
export function siteHeader(locale: Locale, current?: SiteSection): SiteHeader {
	const home = localizedPath(locale, '/')

	return {
		links: {
			home,
			docs: docsRoute('index', { locale }),
			compare: localizedPath(locale, '/compare'),
			skills: current === 'home' ? `${home}#ai` : docsRoute('ai/skills', { locale }),
			quickStart: docsRoute('getting-started/quick-start', { locale }),
		},
		labels: {
			home: t(locale, 'site.home'),
			docs: t(locale, 'site.docs'),
			compare: t(locale, 'site.compare'),
			skills: t(locale, 'site.skills'),
			github: t(locale, 'site.github'),
			cta: t(locale, 'site.cta'),
			mainNavigation: t(locale, 'site.mainNavigation'),
			language: t(locale, 'site.language'),
			menu: t(locale, 'docs.menu'),
		},
	}
}
