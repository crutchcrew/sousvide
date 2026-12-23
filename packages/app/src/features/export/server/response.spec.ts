import { describe, expect, it } from 'bun:test'

import { EXPORT_FORMATS, type ExportFormat } from '#/lib/exports'
import { HttpError } from '#/server/http'

import { chooseSections } from './response'

const NO_HISTORY: ExportFormat = {
	title: 'No history',
	sections: {
		...EXPORT_FORMATS.sousvide.sections,
		history: { held: false, reason: 'This app keeps no history.' },
	},
}

describe('chooseSections', () => {
	it('takes all the format holds when nothing is chosen', () => {
		expect([...chooseSections(NO_HISTORY, null)]).toEqual([
			'subscriptions',
			'playlists',
			'watchLater',
			'liked',
			'dislikes',
			'hiddenChannels',
			'hiddenVideos',
		])
	})

	it('takes each chosen kind once', () => {
		expect([...chooseSections(NO_HISTORY, 'liked,playlists,liked,')]).toEqual([
			'liked',
			'playlists',
		])
	})

	it('answers with the reason for a kind the format can’t hold', () => {
		expect(() => chooseSections(NO_HISTORY, 'liked,history')).toThrow(
			new HttpError(400, 'UNSUPPORTED_TYPE', 'This app keeps no history.'),
		)
	})
})
