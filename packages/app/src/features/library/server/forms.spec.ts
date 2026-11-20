import { afterEach, beforeAll, describe, expect, it, mock, spyOn } from 'bun:test'

import { db } from '#/server/db'
import { systemPlaylistId, systemPlaylists } from '#/server/db/schema/library'
import { toUser } from '#/server/user'
import { playlistFactory } from '#tests/factories/playlist'
import { playlistVideoFactory } from '#tests/factories/playlist-video'
import { userRowFactory } from '#tests/factories/user'
import { videoFactory } from '#tests/factories/video'

import { submitHistoryForm, submitPlaylistForm } from './forms'
import { readPlaylistHead } from './playlist'
import { listPlaylistEntries } from './playlist-entries'
import * as youtubePlaylist from './youtube-playlist'

/* The forms run the commands on the default database, which outlives a run: every row gets a fresh id. */
const suffix = crypto.randomUUID().replaceAll('-', '')

const aliceRow = await userRowFactory
	.transient({ db })
	.create({ id: suffix.slice(0, 16), username: `alice-${suffix}` })

const alice = toUser(aliceRow)

const tripId = `trip${suffix.slice(0, 12)}`

const doomedId = `doomed${suffix.slice(0, 10)}`

const videoId = `v${suffix.slice(0, 9)}A`

function post(fields: Record<string, string>): Request {
	return new Request('http://localhost/playlist', {
		method: 'POST',
		body: new URLSearchParams(fields),
	})
}

describe('library forms', () => {
	beforeAll(async () => {
		for (const row of systemPlaylists(alice.id)) {
			// oxlint-disable-next-line eslint/no-await-in-loop -- Three rows.
			await playlistFactory.transient({ db }).create(row)
		}

		await playlistFactory.transient({ db }).create({ id: tripId, userId: alice.id, title: 'Trip' })
		await playlistFactory
			.transient({ db })
			.create({ id: doomedId, userId: alice.id, title: 'Doomed' })
		await videoFactory.transient({ db }).create({ id: videoId })

		await playlistVideoFactory
			.transient({ db })
			.create({ playlistId: systemPlaylistId(alice.id, 'history'), videoId })
	})

	describe('submitPlaylistForm', () => {
		afterEach(() => {
			mock.restore()
		})

		it('edit changes the playlist and returns to its page', async () => {
			const result = await submitPlaylistForm(
				alice,
				tripId,
				post({ intent: 'edit', title: 'Road trip', description: 'South', privacy: 'unlisted' }),
			)

			expect([result, readPlaylistHead(tripId)]).toMatchObject([
				{ ok: true, redirect: `/playlist?list=${tripId}` },
				{ title: 'Road trip', description: 'South', privacy: 'unlisted' },
			])
		})

		it('edit answers a taken title with 409 and what was typed', async () => {
			const result = await submitPlaylistForm(
				alice,
				tripId,
				post({ intent: 'edit', title: 'Doomed', description: 'Typed', privacy: 'private' }),
			)

			expect(result).toEqual({
				ok: false,
				status: 409,
				message: 'A playlist with this title already exists.',
				values: { title: 'Doomed', description: 'Typed', privacy: 'private' },
			})
		})

		it('edit refuses a system playlist with 403', async () => {
			const result = await submitPlaylistForm(alice, 'WL', post({ intent: 'edit', title: 'Later' }))

			expect(result).toMatchObject({ ok: false, status: 403 })
		})

		it.each([
			['the page the form was on', '/feed/playlists?sort=recent', '/feed/playlists?sort=recent'],
			['the home page for an address on another site', 'https://evil.example/', '/'],
		])('delete deletes the playlist and returns to %s', async (_, next, redirect) => {
			const id = `gone${crypto.randomUUID().replaceAll('-', '').slice(0, 12)}`

			await playlistFactory.transient({ db }).create({ id, userId: alice.id, title: id })

			const result = await submitPlaylistForm(alice, id, post({ intent: 'delete', next }))

			expect([result, readPlaylistHead(id)]).toEqual([{ ok: true, redirect }, null])
		})

		it('copy saves the YouTube playlist as a new one and opens it', async () => {
			spyOn(youtubePlaylist, 'listYoutubePlaylistVideoIds').mockResolvedValue({
				title: `Space ${suffix}`,
				videoIds: [videoId],
			})

			const result = await submitPlaylistForm(alice, 'PLspace0000000001', post({ intent: 'copy' }))
			const redirect = result.ok ? result.redirect : ''
			const copy = readPlaylistHead(redirect.replace('/playlist?list=', ''))

			expect(copy).toMatchObject({ userId: alice.id, title: `Space ${suffix}`, videoCount: 1 })
		})

		it.each([
			['an unknown intent', { intent: 'rename' }],
			['no intent', { title: 'Trip' }],
			['an unknown privacy', { intent: 'edit', privacy: 'open' }],
		])('answers 400 for %s', async (_, fields) => {
			const result = await submitPlaylistForm(alice, tripId, post(fields))

			expect(result).toMatchObject({ ok: false, status: 400, values: {} })
		})
	})

	describe('submitHistoryForm', () => {
		it('clear empties the watch history and returns to the history page', async () => {
			const result = await submitHistoryForm(alice, post({ intent: 'clear' }))

			expect([result, listPlaylistEntries(systemPlaylistId(alice.id, 'history')).entries]).toEqual([
				{ ok: true, redirect: '/feed/history' },
				[],
			])
		})

		it('answers 400 without the intent', async () => {
			expect(await submitHistoryForm(alice, post({}))).toMatchObject({ ok: false, status: 400 })
		})
	})
})
