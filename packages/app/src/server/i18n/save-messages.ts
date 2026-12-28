import type { SaveMessages } from '#/lib/playlist-saves'

import { pluralMessage } from './format'
import * as m from './paraglide/messages'

/** What the Save video dialog says about several playlists, in the request's language. */
export function saveMessages(): SaveMessages {
	return {
		added: pluralMessage(m.save_added_count),
		removed: pluralMessage(m.save_removed_count),
		thenRemoved: pluralMessage((inputs) =>
			m.save_then_removed_count({ ...inputs, saved: '{saved}' }),
		),
		failed: pluralMessage(m.save_failed_count),
	}
}
