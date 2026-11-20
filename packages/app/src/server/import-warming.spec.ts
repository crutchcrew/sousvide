import { describe, expect, it, setSystemTime } from 'bun:test'

import { userRowFactory } from '#tests/factories/user'

import { db } from './db'
import { cancelWarming, clearPendingCancel, trackWarming, warmingProgress } from './import-warming'

describe('import warming', () => {
	it('cancelWarming aborts the running warm-up', async () => {
		const { id: userId } = await userRowFactory
			.transient({ db })
			.create({ id: crypto.randomUUID(), username: crypto.randomUUID() })

		const seen: AbortSignal[] = []

		const running = trackWarming(userId, async (_report, signal) => {
			seen.push(signal)
			await new Promise((resolve) => {
				signal.addEventListener('abort', resolve, { once: true })
			})
		})

		expect(warmingProgress(userId)).not.toBeNull()
		expect(cancelWarming(userId)).toBe(true)
		await running
		expect(seen[0]?.aborted).toBe(true)
		expect(warmingProgress(userId)).toBeNull()
	})

	it('a cancel that arrives before the warm-up starts cancels that warm-up once', async () => {
		const { id: userId } = await userRowFactory
			.transient({ db })
			.create({ id: crypto.randomUUID(), username: crypto.randomUUID() })

		const states: boolean[] = []

		expect(cancelWarming(userId)).toBe(false)
		await trackWarming(userId, async (_report, signal) => {
			await Promise.resolve()
			states.push(signal.aborted)
		})
		await trackWarming(userId, async (_report, signal) => {
			await Promise.resolve()
			states.push(signal.aborted)
		})
		expect(states).toEqual([true, false])
	})

	it('a held cancel is dropped when a new import starts, and expires after a while', async () => {
		const { id: userId } = await userRowFactory
			.transient({ db })
			.create({ id: crypto.randomUUID(), username: crypto.randomUUID() })

		const states: boolean[] = []

		async function start(): Promise<void> {
			await trackWarming(userId, async (_report, signal) => {
				await Promise.resolve()
				states.push(signal.aborted)
			})
		}

		cancelWarming(userId)
		clearPendingCancel(userId)
		await start()

		cancelWarming(userId)
		setSystemTime(Date.now() + 11_000)
		cancelWarming(crypto.randomUUID())
		await start()
		setSystemTime()

		expect(states).toEqual([false, false])
	})
})
