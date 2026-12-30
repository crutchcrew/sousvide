import { pluralMessage } from '#/server/i18n/format'
import * as m from '#/server/i18n/paraglide/messages'

import type { ImportMessages } from '../shared/messages'

/** The import's counts in the request's language; the import is an island, so it gets them as props. */
export function importMessages(): ImportMessages {
	return {
		channels: pluralMessage(m.channels_count),
		playlists: pluralMessage(m.playlists_count),
		videos: pluralMessage(m.videos_count),
		positions: pluralMessage(m.import_positions_count),
		files: pluralMessage(m.files_count),
		added: pluralMessage(m.import_added_count),
		existing: pluralMessage(m.import_existing_count),
		skipped: pluralMessage(m.import_skipped_count),
	}
}
