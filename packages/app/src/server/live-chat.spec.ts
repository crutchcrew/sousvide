import { describe, expect, it } from 'bun:test'

import nextLive from '#tests/fixtures/live-chat/next-live.json'
import nextNoReplay from '#tests/fixtures/live-chat/next-no-replay.json'
import nextReplay from '#tests/fixtures/live-chat/next-replay.json'
import nextVideo from '#tests/fixtures/live-chat/next-video.json'

import { decodeCursor } from './cursor'
import { chatCursor, chatOf } from './live-chat'
import { parseWatchNext } from './watch-next'

const LIVE = { token: '0ofMyAOEARpeQ2lrcUp3b1lWVU5G%3D%3D', isReplay: false }

const REPLAY = { token: 'op2w0wRyGl5DaWtxSndvWVZVTkY%3D', isReplay: true }

describe('live-chat', () => {
	describe('the chat of a /next response', () => {
		it('is the Top chat of a live stream', () => {
			expect(parseWatchNext(nextLive).chat).toEqual(LIVE)
		})

		it('is the replay of a past stream', () => {
			expect(parseWatchNext(nextReplay).chat).toEqual(REPLAY)
		})

		it.each([
			['a regular video', nextVideo],
			['a past stream without a replay', nextNoReplay],
		])('is null for %s', (_, next) => {
			expect(parseWatchNext(next).chat).toBeNull()
		})
	})

	describe('chatOf', () => {
		it.each([
			[true, LIVE],
			[false, REPLAY],
		])('hands out a cursor of the video (live: %p)', (liveNow, chat) => {
			const shown = chatOf('chatVideo00', { liveNow, chat })

			expect(shown?.isReplay).toBe(chat.isReplay)
			expect(decodeCursor(chatCursor('chatVideo00'), shown?.cursor ?? '')).toEqual(chat)
		})

		it.each([
			['a waiting room', { liveNow: false, chat: LIVE }],
			['a live stream with a replay token', { liveNow: true, chat: REPLAY }],
			['no chat', { liveNow: true, chat: null }],
		])('is null for %s', (_, state) => {
			expect(chatOf('chatVideo00', state)).toBeNull()
		})
	})
})
