import type { MessageKey } from './i18n/en'

export interface SidebarSection {
	id: string
	/** The i18n key of the section label. */
	label: MessageKey
	/** Page slugs: the path under `content/<locale>/` without `.md`. `index` is the docs root. */
	pages: readonly string[]
}

export const SIDEBAR = [
	{
		id: 'gettingStarted',
		label: 'section.gettingStarted',
		pages: ['index', 'getting-started/quick-start', 'getting-started/requirements'],
	},
	{
		id: 'install',
		label: 'section.install',
		pages: ['install/docker', 'install/source', 'install/reverse-proxy'],
	},
	{
		id: 'configure',
		label: 'section.configure',
		pages: ['configure/access', 'configure/public-instance'],
	},
	{
		id: 'operate',
		label: 'section.operate',
		pages: ['operate/monitoring', 'operate/backups', 'operate/upgrades', 'operate/limits'],
	},
	{
		id: 'use',
		label: 'section.use',
		pages: ['use/watching', 'use/subscriptions', 'use/library', 'use/settings', 'use/apps'],
	},
	{
		id: 'troubleshooting',
		label: 'section.troubleshooting',
		pages: ['troubleshooting/playback', 'troubleshooting/connectivity'],
	},
	{
		id: 'reference',
		label: 'section.reference',
		pages: [
			'reference/environment-variables',
			'reference/admin-cli',
			'reference/endpoints',
			'reference/api',
		],
	},
	{
		id: 'ai',
		label: 'section.ai',
		pages: ['ai/skills', 'ai/llms-txt'],
	},
] as const satisfies readonly SidebarSection[]

export type SidebarSectionId = (typeof SIDEBAR)[number]['id']

/** Every page slug in reading order. */
export const PAGE_SLUGS: readonly string[] = SIDEBAR.flatMap((section) => section.pages)

/** The section a page belongs to, or undefined for an unknown slug. */
export function sectionOf(slug: string): SidebarSection | undefined {
	return SIDEBAR.find((section) => section.pages.some((page) => page === slug))
}

export interface PageNeighbours {
	previous: string | undefined
	next: string | undefined
}

/** The pages before and after a page in reading order, for the previous and next links. */
export function neighbours(slug: string): PageNeighbours {
	const index = PAGE_SLUGS.indexOf(slug)

	if (index === -1) {
		return { previous: undefined, next: undefined }
	}

	return { previous: PAGE_SLUGS[index - 1], next: PAGE_SLUGS[index + 1] }
}
