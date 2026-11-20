/** Where the website is published, at the root of its own domain. The only place this URL is written down. */
export const siteUrl = 'https://sousvide.crutchcrew.org'

export const repositoryUrl = 'https://github.com/crutchcrew/sousvide'

/** Where a docs page's source lives, for the "Edit on GitHub" link. */
export function editUrl(slug: string, locale = 'en'): string {
	return `${repositoryUrl}/edit/main/packages/website/content/${locale}/${slug}.md`
}
