import type { ExportFormatId } from '#/lib/exports'

import { writeNewPipe } from './formats/newpipe'
import { writeNewPipeSubscriptions } from './formats/newpipe-subscriptions'
import { writePiped } from './formats/piped'
import { writeSousvide } from './formats/sousvide'
import type { ExportWriter } from './writer'

/** The writer of each format in `lib/exports.ts`, in the same order. */
export const EXPORT_WRITERS: Record<ExportFormatId, ExportWriter> = {
	sousvide: writeSousvide,

	// `takeout`

	// `freetube`

	// `invidious`

	// `tubehaus`

	newpipe: writeNewPipe,
	'newpipe-subscriptions': writeNewPipeSubscriptions,
	piped: writePiped,

	// `opml`
}
