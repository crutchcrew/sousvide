import { describe, expect, it } from 'bun:test'

import { createPasswordWork, PasswordBusyError } from '#/server/password-work'

/** A task that yields `value` once `door` opens; with no door, after one microtask. */
function taskOf<T>(value: T, door: Promise<boolean> = Promise.resolve(true)): () => Promise<T> {
	return async () => {
		await door

		return value
	}
}

describe('createPasswordWork', () => {
	it('never runs more tasks at once than the concurrency', async () => {
		const work = createPasswordWork({ concurrency: 2 })
		const door = Promise.withResolvers<boolean>()
		let running = 0
		let peak = 0

		function tracked(index: number): () => Promise<number> {
			return async () => {
				running += 1
				peak = Math.max(peak, running)
				await door.promise
				running -= 1

				return index
			}
		}

		const results: Promise<number>[] = []

		for (let index = 0; index < 10; index += 1) {
			results.push(work.run(tracked(index)))
		}

		await Promise.resolve()
		door.resolve(true)

		expect(await Promise.all(results)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9])
		expect(peak).toBe(2)
	})

	it('starts waiting tasks in the order they arrived', async () => {
		const work = createPasswordWork({ concurrency: 1 })
		const started: number[] = []
		const doors = Array.from({ length: 4 }, () => Promise.withResolvers<boolean>())

		const results: Promise<number>[] = []

		for (const [index, door] of doors.entries()) {
			results.push(
				work.run(async () => {
					started.push(index)
					await door.promise

					return index
				}),
			)
		}

		for (const door of doors) {
			door.resolve(true)
		}

		await Promise.all(results)

		expect(started).toEqual([0, 1, 2, 3])
	})

	it('releases its slot when a task rejects', async () => {
		const work = createPasswordWork({ concurrency: 1 })

		const failing = work.run(async () => {
			await Promise.resolve()
			throw new Error('boom')
		})

		const following = work.run(taskOf('ran'))
		const [failure] = await Promise.allSettled([failing])

		expect(failure).toMatchObject({ status: 'rejected', reason: new Error('boom') })
		expect(await following).toBe('ran')
		expect(await work.run(taskOf('again'))).toBe('again')
	})

	it('rejects with PasswordBusyError when the queue is full', async () => {
		const work = createPasswordWork({ concurrency: 1, maxWaiting: 1 })
		const door = Promise.withResolvers<boolean>()

		const active = work.run(taskOf('active', door.promise))
		const queued = work.run(taskOf('queued'))
		const [overflow] = await Promise.allSettled([work.run(taskOf('overflow'))])

		expect(overflow).toMatchObject({ status: 'rejected', reason: new PasswordBusyError() })

		door.resolve(true)
		await active

		expect(await queued).toBe('queued')
		expect(await work.run(taskOf('after'))).toBe('after')
	})
})
