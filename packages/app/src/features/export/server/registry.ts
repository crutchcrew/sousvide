import type { ExportFormatId } from '#/lib/exports'

import { writeInvidious } from './formats/invidious'
import { writeOpml } from './formats/opml'
import { writeSousvide } from './formats/sousvide'
import { writeTubeHaus } from './formats/tubehaus'
import type { ExportWriter } from './writer'

/** The writer of each format in `lib/exports.ts`, in the same order. */
export const EXPORT_WRITERS: Record<ExportFormatId, ExportWriter> = {
	sousvide: writeSousvide,

	// `takeout`

	// `freetube`

	invidious: writeInvidious,

	tubehaus: writeTubeHaus,

	// `newpipe`

	// `piped`

	opml: writeOpml,
}
