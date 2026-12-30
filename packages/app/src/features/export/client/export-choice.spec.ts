import { describe, expect, it } from 'bun:test'

import { choices, chosen, describeFormat, exportUrl } from './export-choice'

describe('export choices', () => {
	it('offers dislikes and hidden content only where they fit, and reasons for the rest', () => {
		expect(choices('sousvide')).toHaveLength(8)
		expect(choices('invidious').map(({ section }) => section)).toEqual([
			'subscriptions',
			'playlists',
			'liked',
			'watchLater',
			'history',
		])
		expect(choices('opml').map(({ reason }) => reason === null)).toEqual([
			true,
			false,
			false,
			false,
			false,
		])
	})

	it('asks for everything without a list, and for a part by name', () => {
		expect(exportUrl('sousvide', [])).toBe('/api/exports/sousvide')
		expect(exportUrl('sousvide', ['dislikes', 'history'])).toBe(
			'/api/exports/sousvide?types=subscriptions,playlists,liked,watchLater,hiddenChannels,hiddenVideos',
		)
		// Unticked for a backup, but this file never has them.
		expect(exportUrl('invidious', ['dislikes'])).toBe('/api/exports/invidious')
		expect(exportUrl('opml', ['history'])).toBe('/api/exports/opml')
	})

	it('has nothing left when all a format holds is unticked', () => {
		expect(chosen('opml', ['subscriptions'])).toEqual([])
	})

	it('says what a format keeps and leaves out', () => {
		expect(describeFormat('opml', 'en')).toBe(
			'OPML keeps Subscriptions. It leaves out Playlists, Liked videos, Watch later, and Watch history.',
		)
	})
})
