import { afterEach, describe, expect, it, mock, spyOn } from 'bun:test'

import * as files from '#/features/import/server/file'

import { ask, call, confirm, EMPTY_UPLOAD, newUser } from './_fixtures'
import { POST as preview } from './preview'

const OPML = '<opml><body/></opml>'

/** One tick of the event loop, long enough for a request that is not blocked to finish. */
async function tick(): Promise<void> {
	await new Promise((resolve) => {
		setTimeout(resolve, 20)
	})
}

/**
 * A first read that stops when told but is slow to let go; every later read finishes at once. `read`
 * says what the first one is doing, so a test can act exactly between its cancellation and its release.
 */
function slowFirstRead() {
	const started = Promise.withResolvers<undefined>()
	const aborted = Promise.withResolvers<undefined>()
	const release = Promise.withResolvers<undefined>()
	const read = { released: false, parsed: 0 }

	const parse = spyOn(files, 'parseUpload').mockImplementation(async (_upload, signal) => {
		read.parsed += 1

		if (read.parsed > 1) {
			return EMPTY_UPLOAD
		}

		started.resolve()

		await new Promise((resolve) => {
			signal?.addEventListener('abort', resolve)
		})

		aborted.resolve()
		await release.promise
		read.released = true
		signal?.throwIfAborted()

		return EMPTY_UPLOAD
	})

	return { parse, read, started, aborted, release }
}

/* Watches the wait's own timer (the only 20 s one), which a test can also run out early. */
function watchWaitTimer() {
	const set = spyOn(globalThis, 'setTimeout')
	const clear = spyOn(globalThis, 'clearTimeout')

	function waits() {
		return set.mock.calls.flatMap(([run, ms], index) => (ms === 20_000 ? [{ run, index }] : []))
	}

	return {
		waits,
		cleared: (index: number) =>
			clear.mock.calls.some(([handle]) => handle === set.mock.results[index]?.value),
	}
}

describe('file-first import replacement chain', () => {
	afterEach(() => {
		mock.restore()
	})

	describe('three files chosen in a row while the first is slow to stop', () => {
		it('answers the newest, and cancels the older ones without holding the gate', async () => {
			const user = await newUser()
			const first = slowFirstRead()

			const a = ask(OPML, user)
			await first.started.promise

			const b = ask(OPML, user)
			await first.aborted.promise

			const c = ask(OPML, user)

			/* B is replaced while it waits: it answers at once, though A has not let go. */
			const second = await b

			expect(second.status).toBe(499)
			expect(first.read.released).toBe(false)

			/* C waits for A, not for B, which never held the gate. */
			expect(await Promise.race([c, tick()])).toBeUndefined()

			first.release.resolve()

			const third = await c

			const first499 = await a

			expect(first499.status).toBe(499)
			expect(third.status).toBe(200)
			expect(first.read.parsed).toBe(2)
		})

		it('keeps the gate held by the first read while the replaced one is cancelled', async () => {
			const user = await newUser()
			const first = slowFirstRead()

			const a = ask(OPML, user)
			await first.started.promise

			const controller = new AbortController()

			const b = call({
				handler: preview,
				path: '/api/imports/preview',
				body: OPML,
				user,
				signal: controller.signal,
			})

			await first.aborted.promise
			controller.abort()

			const cancelled = await b

			expect(cancelled.status).toBe(499)

			/* B never held the gate, so ending it must not open it for an import while A still has it. */
			const importing = await confirm({ body: OPML, user, types: 'subscriptions' })

			expect(importing.status).toBe(409)

			first.release.resolve()
			await a
			const again = await ask(OPML, user)

			expect(again.status).toBe(200)
		})
	})

	describe('a client abort between replacement and new read', () => {
		it('keeps the chain visible so a new read waits for the gate instead of an immediate 409', async () => {
			const user = await newUser()
			const first = slowFirstRead()

			const a = ask(OPML, user)
			await first.started.promise

			const bController = new AbortController()

			const b = call({
				handler: preview,
				path: '/api/imports/preview',
				body: OPML,
				user,
				signal: bController.signal,
			})

			await first.aborted.promise

			/* Client disconnects B while A has not let go. */
			bController.abort()
			const cancelled = await b
			expect(cancelled.status).toBe(499)
			expect(first.read.released).toBe(false)

			/* A still holds: a confirming import is refused. */
			const importing = await confirm({ body: OPML, user, types: 'subscriptions' })
			expect(importing.status).toBe(409)

			/* C must wait for the chain through A, not see an empty map and immediately 409. */
			const c = ask(OPML, user)
			expect(await Promise.race([c, tick()])).toBeUndefined()

			first.release.resolve()

			const third = await c
			expect(third.status).toBe(200)

			const first499 = await a
			expect(first499.status).toBe(499)
		})
	})

	describe('a replacement that waits too long', () => {
		it('stops waiting and is turned away, and clears its timer', async () => {
			const user = await newUser()
			const held = Promise.withResolvers<undefined>()
			const started = Promise.withResolvers<undefined>()

			/* A parse that ignores the signal for good, as a synchronous parse of a big file would. */
			spyOn(files, 'parseUpload').mockImplementation(async () => {
				started.resolve()
				await held.promise

				return EMPTY_UPLOAD
			})

			const timers = watchWaitTimer()
			const a = ask(OPML, user)
			await started.promise

			const b = ask(OPML, user)

			while (timers.waits().length === 0) {
				// oxlint-disable-next-line eslint/no-await-in-loop
				await tick()
			}

			const [wait] = timers.waits()

			wait.run()

			const turnedAway = await b

			expect(turnedAway.status).toBe(409)
			expect(timers.cleared(wait.index)).toBe(true)

			held.resolve()
			await a
		})

		it('clears its timer when the file it replaced lets go first', async () => {
			const user = await newUser()
			const first = slowFirstRead()
			const timers = watchWaitTimer()

			const a = ask(OPML, user)
			await first.started.promise

			const b = ask(OPML, user)
			await first.aborted.promise

			first.release.resolve()

			const replacement = await b

			expect(replacement.status).toBe(200)
			await a
			expect(timers.waits()).toHaveLength(1)
			expect(timers.cleared(timers.waits()[0]?.index ?? -1)).toBe(true)
		})
	})
})
