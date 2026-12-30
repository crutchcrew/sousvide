import { describe, expect, it, mock } from 'bun:test'

import { saveMessages } from '#tests/helpers/messages'

import {
	applyChanges,
	createPlaylist,
	failedMessage,
	listPlaylists,
	removeFromWatchLater,
	saveAtOnce,
	savedMessage,
	saveMarks,
	saveToNewPlaylist,
	saveToWatchLater,
} from './playlist-saves'

const tripPlaylist = { id: 'trip', title: 'Road trip', kind: null, checked: false, contains: true }

const takenPlaylist = { id: 'taken', title: 'Taken', kind: null, checked: true, contains: false }

const keptPlaylist = { id: 'kept', title: 'Kept', kind: null, checked: true, contains: true }

const tripChange = { id: 'trip', title: 'Road trip', kind: null, add: false }

const takenChange = { id: 'taken', title: 'Taken', kind: null, add: true }

const watchLaterChange = { id: 'WL', title: 'Watch later', kind: 'watch_later', add: true }

/** Answers the requests with these statuses, in the order they are sent. */
function sendAnswering(...statuses: number[]) {
	const send = mock()

	for (const status of statuses) {
		send.mockResolvedValueOnce(new Response(null, { status }))
	}

	return send
}

describe('playlist saves', () => {
	describe('listPlaylists', () => {
		it('checks the playlists that hold the video and leaves history out', async () => {
			const send = mock().mockResolvedValue(
				Response.json({
					playlists: [
						{ id: 'HL', title: 'History', kind: 'history', contains: true },
						{ id: 'WL', title: 'Watch later', kind: 'watch_later', contains: true },
						{ id: 'taken', title: 'Taken', kind: null, contains: false },
					],
				}),
			)

			expect(await listPlaylists('videoA', send)).toEqual([
				{ id: 'WL', title: 'Watch later', kind: 'watch_later', contains: true, checked: true },
				{ id: 'taken', title: 'Taken', kind: null, contains: false, checked: false },
			])
		})
	})

	describe('createPlaylist', () => {
		it("resolves with the server's message when it refuses the title", async () => {
			const send = mock().mockResolvedValue(
				Response.json({ error: { message: 'Taken title' } }, { status: 409 }),
			)

			expect(await createPlaylist('Taken', send)).toEqual({ error: 'Taken title' })
		})
	})

	describe('applyChanges', () => {
		it('adds with PUT, removes with DELETE and counts a request that never arrived as failed', async () => {
			const send = mock()
				.mockResolvedValueOnce(new Response(null, { status: 204 }))
				.mockRejectedValueOnce(new TypeError('Failed to fetch'))

			expect(await applyChanges('videoA', [tripChange, takenChange], send)).toEqual({
				applied: [tripChange],
				failed: [takenChange],
			})
			expect(send.mock.calls).toEqual([
				['/api/playlists/trip/videos/videoA', { method: 'DELETE' }],
				['/api/playlists/taken/videos/videoA', { method: 'PUT' }],
			])
		})
	})

	describe('saveMarks', () => {
		it('sends only the checkboxes that differ from what the server holds', async () => {
			const send = sendAnswering(204, 204)

			const saved = await saveMarks('videoA', [tripPlaylist, takenPlaylist, keptPlaylist], send)

			expect(send.mock.calls).toEqual([
				['/api/playlists/trip/videos/videoA', { method: 'DELETE' }],
				['/api/playlists/taken/videos/videoA', { method: 'PUT' }],
			])
			expect(saved).toEqual({
				playlists: [
					{ ...tripPlaylist, contains: false },
					{ ...takenPlaylist, contains: true },
					keptPlaylist,
				],
				applied: [tripChange, takenChange],
				failed: [],
			})
		})

		describe('when one request of several fails', () => {
			it('keeps every checkbox, names what failed and owes only that on the next save', async () => {
				const failed = await saveMarks(
					'videoA',
					[tripPlaylist, takenPlaylist],
					sendAnswering(204, 500),
				)

				expect(failed).toEqual({
					playlists: [{ ...tripPlaylist, contains: false }, takenPlaylist],
					applied: [tripChange],
					failed: [takenChange],
				})
				expect(failedMessage(failed.failed, saveMessages())).toBe(
					"Couldn't save to “Taken”. Try again.",
				)

				const retry = sendAnswering(204)

				await saveMarks('videoA', failed.playlists, retry)

				expect(retry.mock.calls).toEqual([
					['/api/playlists/taken/videos/videoA', { method: 'PUT' }],
				])
			})
		})

		it('counts the playlists when more than one fails', async () => {
			const failed = await saveMarks(
				'videoA',
				[tripPlaylist, takenPlaylist],
				sendAnswering(500, 500),
			)

			expect(failedMessage(failed.failed, saveMessages())).toBe(
				"Couldn't update 2 playlists. Try again.",
			)
		})
	})

	describe('savedMessage', () => {
		it.each([
			[[], null],
			[[takenChange], 'Saved to “Taken”'],
			[[watchLaterChange], 'Saved to Watch later'],
			[[takenChange, watchLaterChange], 'Saved to 2 playlists'],
			[[tripChange], 'Removed from “Road trip”'],
			[[takenChange, tripChange], 'Saved to “Taken”, removed from “Road trip”'],
			[[tripChange, { ...tripChange, add: true }], 'Saved to “Road trip”'],
			[
				[takenChange, tripChange, { ...tripChange, id: 'other' }],
				'Saved to “Taken”, removed from 2 playlists',
			],
		])('says where the video went: %j', (applied, message) => {
			expect(savedMessage(applied, saveMessages())).toBe(message)
		})
	})

	describe('saveAtOnce', () => {
		it.each([
			[200, true, { ok: true, message: 'Saved to “Taken”' }],
			[204, false, { ok: true, message: 'Removed from “Taken”' }],
			[500, true, { ok: false, message: "Couldn't save to “Taken”. Try again." }],
			[500, false, { ok: false, message: "Couldn't remove from “Taken”. Try again." }],
		])('answers %i to add=%p with %j', async (status, add, outcome) => {
			const save = { playlist: takenPlaylist, add }

			expect(await saveAtOnce('videoA', save, sendAnswering(status))).toEqual(outcome)
		})
	})

	describe('saveToNewPlaylist', () => {
		const freshPlaylist = { id: 'fresh', title: 'Fresh', kind: null }

		it.each([
			[201, true, 'Saved to “Fresh”'],
			[500, false, "Couldn't save to “Fresh”. Try again."],
		])('answers %i with the playlist checked=%p and “%s”', async (status, checked, message) => {
			const send = sendAnswering(status)

			expect(await saveToNewPlaylist('videoA', freshPlaylist, send)).toEqual({
				playlist: { ...freshPlaylist, checked, contains: checked },
				message,
			})
			expect(send.mock.calls).toEqual([['/api/playlists/fresh/videos/videoA', { method: 'PUT' }]])
		})
	})

	describe('saveToWatchLater', () => {
		it.each([
			[201, 'saved'],
			[200, 'already'],
			[500, 'failed'],
		] as const)('takes %i as %s, from the one request it sends', async (status, outcome) => {
			const send = sendAnswering(status)

			expect(await saveToWatchLater('videoA', send)).toBe(outcome)
			expect(send.mock.calls).toEqual([['/api/playlists/WL/videos/videoA', { method: 'PUT' }]])
		})

		it('fails when the request never arrives', async () => {
			const send = mock().mockRejectedValue(new TypeError('offline'))

			expect(await saveToWatchLater('videoA', send)).toBe('failed')
		})
	})

	describe('removeFromWatchLater', () => {
		it('removes the video and says whether that worked', async () => {
			const send = sendAnswering(204, 500)

			expect([
				await removeFromWatchLater('videoA', send),
				await removeFromWatchLater('videoA', send),
			]).toEqual([true, false])
			expect(send.mock.calls[0]).toEqual(['/api/playlists/WL/videos/videoA', { method: 'DELETE' }])
		})
	})
})
