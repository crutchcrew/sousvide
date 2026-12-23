import type { ExportFormatId } from '#/lib/exports'

import { writeFreeTube } from './formats/freetube'
import { writeInvidious } from './formats/invidious'
import { writeOpml } from './formats/opml'
import { writeSousvide } from './formats/sousvide'
import { writeTakeout } from './formats/takeout'
import { writeTubeHaus } from './formats/tubehaus'
import type { ExportWriter } from './writer'

/** The writer of each format in `lib/exports.ts`, in the same order. */
export const EXPORT_WRITERS: Record<ExportFormatId, ExportWriter> = {
	sousvide: writeSousvide,

	takeout: writeTakeout,

	freetube: writeFreeTube,

	invidious: writeInvidious,

	tubehaus: writeTubeHaus,

	// `newpipe`

	// `piped`

	opml: writeOpml,
}
