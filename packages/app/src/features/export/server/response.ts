import { EXPORT_FORMATS, isExportFormat, type ExportFormat } from '#/lib/exports'
import { IMPORT_SECTIONS, parseSections, type ImportSection } from '#/lib/imports'
import { HttpError } from '#/server/http'

import { EXPORT_WRITERS } from './registry'

/**
 * The kinds of data to export: all the format holds, or those of a `types` parameter. Throws
 * `HttpError(400)` for a list with nothing or something unknown in it, or with a kind the format
 * can't hold.
 */
export function chooseSections(format: ExportFormat, types: string | null): Set<ImportSection> {
	if (types === null) {
		return new Set(IMPORT_SECTIONS.filter((section) => format.sections[section].held))
	}

	const chosen = parseSections(types)

	if (chosen === null) {
		throw new HttpError(
			400,
			'NO_TYPES_SELECTED',
			'Select at least one kind of data to export, and only known ones',
		)
	}

	for (const section of chosen) {
		const support = format.sections[section]

		if (!support.held) {
			throw new HttpError(400, 'UNSUPPORTED_TYPE', support.reason)
		}
	}

	return new Set(chosen)
}

/**
 * A user's own library as a file to save. `format` and `types` come from the request as they are;
 * throws `HttpError(404)` for an unknown format and `HttpError(400)` for a wrong list of types.
 */
export function exportResponse(
	userId: string,
	{ format, types }: { format: string | undefined; types: string | null },
): Response {
	if (!isExportFormat(format)) {
		throw new HttpError(404, 'UNKNOWN_EXPORT', 'Unknown export format')
	}

	const { stream, fileName, contentType } = EXPORT_WRITERS[format]({
		userId,
		sections: chooseSections(EXPORT_FORMATS[format], types),
		now: new Date(),
	})

	return new Response(stream, {
		headers: {
			'Content-Type': contentType,
			'Content-Disposition': `attachment; filename="${fileName}"`,
		},
	})
}
