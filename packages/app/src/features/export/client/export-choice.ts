/* The rules of the export picker, apart from its markup: what is offered for a format and what is asked for. */

import { EXPORT_FORMATS, type ExportFormatId } from '#/lib/exports'
import { SECTION_LABELS, type ImportSection } from '#/lib/imports'

/** Always listed, with the reason where a format can't hold one. */
const COMMON: ImportSection[] = ['subscriptions', 'playlists', 'liked', 'watchLater', 'history']

/** Listed only for a format that holds them, which other apps' files don't. */
const RARE: ImportSection[] = ['dislikes', 'hiddenChannels', 'hiddenVideos']

export interface Choice {
	section: ImportSection
	/** Why the format can't hold it; null when it can. */
	reason: string | null
}

export function choices(format: ExportFormatId): Choice[] {
	const { sections } = EXPORT_FORMATS[format]

	return [...COMMON, ...RARE.filter((section) => sections[section].held)].map((section) => {
		const support = sections[section]

		return { section, reason: support.held ? null : support.reason }
	})
}

/** Whether the format leaves out the kinds that aren't listed for it. */
export function onlyInBackup(format: ExportFormatId): boolean {
	return RARE.some((section) => !EXPORT_FORMATS[format].sections[section].held)
}

/** What will be in the file: all the format holds but what was unticked, for this format or another. */
export function chosen(
	format: ExportFormatId,
	unticked: readonly ImportSection[],
): ImportSection[] {
	return choices(format)
		.filter(({ section, reason }) => reason === null && !unticked.includes(section))
		.map(({ section }) => section)
}

/** The download. A format's whole file needs no `types`. */
export function exportUrl(format: ExportFormatId, unticked: readonly ImportSection[]): string {
	const sections = chosen(format, unticked)
	const held = chosen(format, [])
	const query = sections.length === held.length ? '' : `?types=${sections.join(',')}`

	return `/api/exports/${format}${query}`
}

/** "Subscriptions, Playlists and Watch later". */
function listOf(sections: readonly ImportSection[], locale: string): string {
	return new Intl.ListFormat(locale).format(sections.map((section) => SECTION_LABELS[section]))
}

/** Said after another format is picked: what changed below the menu. */
export function describeFormat(format: ExportFormatId, locale: string): string {
	const { title } = EXPORT_FORMATS[format]

	const dropped = choices(format)
		.filter(({ reason }) => reason !== null)
		.map(({ section }) => section)

	const keeps = `${title} keeps ${listOf(chosen(format, []), locale)}.`

	return dropped.length === 0 ? keeps : `${keeps} It leaves out ${listOf(dropped, locale)}.`
}

/** The link's text: the file it downloads, so that it makes sense on its own. */
export function downloadLabel(format: ExportFormatId): string {
	return format === 'sousvide' ? 'Download backup' : `Download ${EXPORT_FORMATS[format].title} file`
}
