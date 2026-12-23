import type { ExportFormatId } from '#/lib/exports'

import { writeFreeTube } from './formats/freetube'
import { writeSousvide } from './formats/sousvide'
import type { ExportWriter } from './writer'

/** The writer of each format in `lib/exports.ts`, in the same order. */
export const EXPORT_WRITERS: Record<ExportFormatId, ExportWriter> = {
	sousvide: writeSousvide,

	// `takeout`

	freetube: writeFreeTube,

	// `invidious`

	// `tubehaus`

	// `newpipe`

	// `piped`

	// `opml`
}
