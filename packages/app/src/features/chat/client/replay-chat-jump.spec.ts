import { afterEach, beforeEach, describe, expect, it, jest, mock } from 'bun:test'

import { chatMessageFactory } from '#tests/factories/chat'

import type { FetchChat } from './chat-api'
import { ReplayChat } from './replay-chat'
import { follow, pageFrom, report, shown } from './replay-chat-test-harness'

describe('ReplayChat seeking forward', () => {
	const fetchPage = mock<FetchChat>()

	function requests() {
		return fetchPage.mock.calls.map(([, { cursor, timeMs }]) => [cursor, timeMs])
	}

	function open() {
		const chat = new ReplayChat({ videoId: 'pastVideo00', cursor: 'first', fetchPage })
		chat.setActive(true)

		return chat
	}

	beforeEach(() => {
		jest.useFakeTimers()
		fetchPage.mockReset()
		fetchPage.mockImplementation(async (_, { cursor, timeMs }) =>
			pageFrom(cursor === 'first' ? (timeMs ?? 0) : Number(cursor)),
		)
	})

	afterEach(() => {
		jest.useRealTimers()
	})

	it.each([
		['playing', false],
		['paused', true],
	])('takes steps forward while %s for one jump once they pass a minute', async (_, paused) => {
		const chat = open()

		await follow(chat, 0)

		for (let seconds = 10; seconds <= 60; seconds += 10) {
			jest.advanceTimersByTime(500)
			// oxlint-disable-next-line eslint/no-await-in-loop -- One step after another.
			await follow(chat, seconds, paused)
		}

		expect(shown(chat)).toContain('at-0')
		expect(requests().filter(([cursor]) => cursor === 'first')).toHaveLength(1)
		jest.advanceTimersByTime(1000)
		await follow(chat, 70, paused)
		await follow(chat, 70)
		expect(requests().at(-1)).toEqual(['first', 70_000])
		expect(shown(chat)).toEqual(['at-70'])
	})

	it('takes a slow drag of the seek bar for one jump once it passes a minute', async () => {
		const chat = open()

		await follow(chat, 0)

		for (let step = 1; step <= 126; step += 1) {
			jest.advanceTimersByTime(16)
			// oxlint-disable-next-line eslint/no-await-in-loop -- One step after another.
			await follow(chat, step / 2)
		}

		/* Two of these seconds were played. */
		expect(requests().at(-1)).toEqual(['first', 62_500])
		expect(shown(chat)).not.toContain('at-0')
	})

	it.each([1, 3])('goes on through minutes of playback at %sx', async (rate) => {
		const chat = open()

		for (let tick = 0; tick <= 800; tick += 1) {
			// oxlint-disable-next-line eslint/no-await-in-loop -- One report after another.
			await report(chat, { seconds: (tick * rate) / 4, paused: false, rate })
			jest.advanceTimersByTime(250)
		}

		expect(requests().filter(([cursor]) => cursor === 'first')).toHaveLength(1)
		expect(shown(chat)).toContain('at-0')
	})

	it('does not add up steps forward with playback in between', async () => {
		const chat = open()

		await follow(chat, 0)

		for (let seconds = 0; seconds < 200; seconds += 20) {
			/* Ten seconds skipped, and ten played. */
			for (let tick = 0; tick <= 40; tick += 1) {
				jest.advanceTimersByTime(250)
				// oxlint-disable-next-line eslint/no-await-in-loop -- One report after another.
				await follow(chat, seconds + 10 + tick / 4)
			}
		}

		expect(requests().filter(([cursor]) => cursor === 'first')).toHaveLength(1)
		expect(shown(chat)).toContain('at-0')
	})

	it.each([
		['58 s at once while playing', [58], false],
		['58 s at once while paused', [58], true],
		['60 s at once while playing', [60], false],
		['60 s at once while paused', [60], true],
		['60 s in steps while playing', [10, 20, 30, 40, 50, 60], false],
		['60 s in steps while paused', [10, 20, 30, 40, 50, 60], true],
	])('plays on after a seek of %s', async (_, steps, paused) => {
		const chat = open()

		await follow(chat, 0)

		for (const seconds of steps) {
			jest.advanceTimersByTime(500)
			// oxlint-disable-next-line eslint/no-await-in-loop -- One step after another.
			await follow(chat, seconds, paused)
		}

		for (let tick = 1; tick <= 40; tick += 1) {
			jest.advanceTimersByTime(250)
			// oxlint-disable-next-line eslint/no-await-in-loop -- One report after another.
			await follow(chat, (steps.at(-1) ?? 0) + tick / 4)
		}

		expect(requests().filter(([cursor]) => cursor === 'first')).toHaveLength(1)
		expect(shown(chat)).toContain('at-0')
	})

	it.each([
		[1, 20],
		[1, 125],
		[2, 20],
		[2, 125],
	])(
		'does not add what was played before each skip at %sx, %s ms after the last report',
		async (rate, lagMs) => {
			const chat = open()
			let seconds = 0

			async function play(ms: number, skipped = 0) {
				jest.advanceTimersByTime(ms)
				seconds += (ms * rate) / 1000 + skipped
				await report(chat, { seconds, paused: false, rate })
			}

			await follow(chat, seconds)
			await play(250)

			for (let skip = 0; skip < 6; skip += 1) {
				// oxlint-disable-next-line eslint/no-await-in-loop -- One report after another.
				await play(250)
				// oxlint-disable-next-line eslint/no-await-in-loop -- One report after another.
				await play(lagMs, 10)
			}

			expect(requests().filter(([cursor]) => cursor === 'first')).toHaveLength(1)
			expect(shown(chat)).toContain('at-0')
			await play(lagMs, 10)
			expect(requests().filter(([cursor]) => cursor === 'first')).toHaveLength(2)
			expect(shown(chat)).not.toContain('at-0')
		},
	)

	it.each([16, 50])('takes an uneven drag with a step every %s ms for one jump', async (stepMs) => {
		const chat = open()
		let seconds = 0

		await follow(chat, seconds)

		for (let step = 0; seconds < 85; step += 1) {
			jest.advanceTimersByTime(stepMs)
			seconds += step % 2 === 0 ? 0.25 : 0.5
			// oxlint-disable-next-line eslint/no-await-in-loop -- One step after another.
			await follow(chat, seconds)
		}

		expect(requests().filter(([cursor]) => cursor === 'first')).toHaveLength(2)
		expect(shown(chat)).not.toContain('at-0')
	})

	it('does not take a short pause before a jump for playback', async () => {
		const chat = open()

		await follow(chat, 0)
		await follow(chat, 0, true)
		jest.advanceTimersByTime(900)
		await follow(chat, 0)
		await follow(chat, 60.5)
		expect(requests().at(-1)).toEqual(['first', 60_500])
		expect(shown(chat)).not.toContain('at-0')
	})

	it('does not add pauses that move the time slightly to a jump', async () => {
		const chat = open()
		let seconds = 60

		await follow(chat, 0)
		jest.advanceTimersByTime(500)
		await follow(chat, seconds)

		for (let pause = 0; pause < 30; pause += 1) {
			for (let tick = 0; tick < 16; tick += 1) {
				jest.advanceTimersByTime(250)
				seconds += 0.25
				// oxlint-disable-next-line eslint/no-await-in-loop -- One report after another.
				await follow(chat, seconds)
			}

			seconds += 0.05
			// oxlint-disable-next-line eslint/no-await-in-loop -- One report after another.
			await follow(chat, seconds, true)
		}

		expect(requests().filter(([cursor]) => cursor === 'first')).toHaveLength(1)
		expect(shown(chat)).toContain('at-0')
	})

	it('does not add up a seek bar that is moved back and forth', async () => {
		const chat = open()

		await follow(chat, 0)

		for (let step = 1; step <= 300; step += 1) {
			jest.advanceTimersByTime(16)
			// oxlint-disable-next-line eslint/no-await-in-loop -- One step after another.
			await follow(chat, 10 + (step % 2) / 2)
		}

		expect(requests().filter(([cursor]) => cursor === 'first')).toHaveLength(1)
		expect(shown(chat)).toContain('at-0')
	})

	it('shows what a short seek while paused reaches, and fetches nothing for it', async () => {
		fetchPage.mockResolvedValueOnce({
			kind: 'ok',
			page: {
				items: [
					chatMessageFactory.build({ id: 'rude', offsetMs: 0 }),
					chatMessageFactory.build({ id: 'kind', offsetMs: 5000 }),
					{ kind: 'removal', messageId: 'rude', channelId: null, offsetMs: 6000 },
					chatMessageFactory.build({ id: 'later', offsetMs: 20_000 }),
				],
				nextCursor: 'more',
				waitMs: 5000,
			},
		})

		const chat = open()

		await follow(chat, 0)
		expect(shown(chat)).toEqual(['rude'])
		jest.advanceTimersByTime(5000)
		await follow(chat, 10, true)
		expect(shown(chat)).toEqual(['kind'])
		expect(fetchPage).toHaveBeenCalledTimes(1)
		await follow(chat, 5, true)
		expect(shown(chat)).toEqual([])
	})
})
