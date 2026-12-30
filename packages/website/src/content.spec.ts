import { describe, expect, it } from 'bun:test'

import GithubSlugger from 'github-slugger'

import { parsePage, readPages, type Page } from './content'
import { LOCALES } from './i18n/locales'
import { buildLlmsFullTxt } from './llms'
import { stripInline } from './page-text'
import { parseMarkdownLink, resolvePageSlug } from './routes'
import { buildSearchIndex } from './search'
import { PAGE_SLUGS } from './sidebar'

const pages = await readPages('en')

const translations = await Promise.all(
	LOCALES.filter((locale) => locale !== 'en').map(async (locale) => readPages(locale)),
)

/* Every page as a reader of its locale gets it: the translation, or the English page it falls back to. */
const byLocale = [
	pages,
	...translations.map((translated) => [
		...translated,
		...pages.filter((page) => !translated.some((other) => other.slug === page.slug)),
	]),
]

function headingIds(page: Page): Set<string> {
	const slugger = new GithubSlugger()

	return new Set(
		[...page.body.matchAll(/^#{1,6}\s+(?<text>.+?)\s*#*$/gmu)].map((match) =>
			slugger.slug(stripInline(match.groups?.text ?? '')),
		),
	)
}

describe('content', () => {
	describe('pages', () => {
		it('every English page has valid frontmatter', () => {
			expect(pages.map((page) => page.slug).toSorted()).toEqual(PAGE_SLUGS.toSorted())
		})

		it('page bodies do not repeat the title as a first-level heading', () => {
			expect(
				[...pages, ...translations.flat()].flatMap((page) =>
					/^# /mu.test(page.body) ? [`${page.locale}/${page.slug}`] : [],
				),
			).toEqual([])
		})

		it('relative .md links point at existing pages and headings, in every locale', () => {
			const broken: string[] = []

			for (const localePages of byLocale) {
				const headings = new Map(localePages.map((page) => [page.slug, headingIds(page)]))

				for (const page of localePages) {
					for (const match of page.body.matchAll(/\]\((?<href>[^)\s]+)\)/gu)) {
						const link = parseMarkdownLink(match.groups?.href ?? '')
						const target = link ? resolvePageSlug(page.slug, link.target) : undefined
						const where = `${page.locale}/${page.slug} -> ${link?.target ?? ''}`

						if (link && (target === undefined || !headings.has(target))) {
							broken.push(where)
						} else if (
							link &&
							link.hash !== '' &&
							headings.get(target ?? '')?.has(link.hash.slice(1)) !== true
						) {
							broken.push(`${where}${link.hash}`)
						}
					}
				}
			}

			expect(broken).toEqual([])
		})
	})

	describe('generated files', () => {
		const llmsPages = pages.map((page) => ({
			slug: page.slug,
			...page.frontmatter,
			body: page.body,
		}))

		it('llms-full.txt has no relative page links left', () => {
			const text = buildLlmsFullTxt(llmsPages, { origin: 'https://example.org' })

			expect(text).not.toMatch(/\]\((?!https?:|#|\/)[^)\s]*\.md/u)
		})

		it('the search index covers every page', () => {
			expect(buildSearchIndex(llmsPages).map((entry) => entry.slug)).toEqual(
				pages.map((page) => page.slug),
			)
		})
	})

	describe('parsePage', () => {
		it('splits frontmatter from the body', () => {
			expect(
				parsePage('---\ntitle: A\ndescription: One sentence.\n---\n\nBody\n', 'en', 'a'),
			).toMatchObject({
				frontmatter: { title: 'A', description: 'One sentence.' },
				body: '\nBody\n',
			})
		})

		it('rejects a page without frontmatter', () => {
			expect(() => parsePage('Body', 'en', 'a')).toThrow('has no frontmatter')
		})

		it('rejects a description with two sentences or unknown keys', () => {
			expect(() => parsePage('---\ntitle: A\ndescription: One. Two.\n---\n', 'en', 'a')).toThrow()
			expect(() => parsePage('---\ntitle: A\ndescription: One.\nx: 1\n---\n', 'en', 'a')).toThrow()
		})

		it('takes a Chinese or Japanese sentence, ending in a full-width mark', () => {
			expect(
				parsePage('---\ntitle: A\ndescription: 一句话。\n---\n', 'zh', 'a').frontmatter.description,
			).toBe('一句话。')
			expect(() =>
				parsePage('---\ntitle: A\ndescription: 一句。两句。\n---\n', 'zh', 'a'),
			).toThrow()
		})
	})
})
