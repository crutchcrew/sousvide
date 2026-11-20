import { afterEach, describe, expect, it, vi } from 'bun:test'

import { parseDuration, parseScheduled, withRequestTimeout } from './youtube'

describe('youtube parsing', () => {
	describe('parseDuration', () => {
		it('parses h:mm:ss', () => {
			expect(parseDuration('3:38:11')).toBe(13_091)
		})
		it('parses m:ss', () => {
			expect(parseDuration('4:05')).toBe(245)
		})
		it('parses 0:ss', () => {
			expect(parseDuration('0:45')).toBe(45)
		})
		it('returns null for non-duration text', () => {
			expect(parseDuration('just uploaded')).toBeNull()
		})
	})

	describe('parseScheduled', () => {
		it('parses "Scheduled for ..." PM', () => {
			expect(parseScheduled('Scheduled for 2/19/27, 7:00 PM')).toBe(Date.UTC(2027, 1, 19, 19, 0))
		})
		it('parses 12 AM as midnight', () => {
			expect(parseScheduled('3/1/27, 12:00 AM')).toBe(Date.UTC(2027, 2, 1, 0, 0))
		})
		it('parses 12 PM as noon', () => {
			expect(parseScheduled('3/1/27, 12:00 PM')).toBe(Date.UTC(2027, 2, 1, 12, 0))
		})
		it('expands 2-digit year to 20YY', () => {
			expect(parseScheduled('1/1/30, 1:00 PM')).toBe(Date.UTC(2030, 0, 1, 13, 0))
		})
		it('returns null for garbage', () => {
			expect(parseScheduled('not a date')).toBeNull()
		})
	})

	describe('withRequestTimeout', () => {
		afterEach(() => {
			vi.useRealTimers()
		})

		it('aborts a hung request after the timeout', () => {
			vi.useFakeTimers()

			let capturedSignal: AbortSignal | undefined

			// oxlint-disable-next-line eslint/func-style, typescript/promise-function-async
			const stub = (_input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
				capturedSignal = init?.signal ?? undefined

				// oxlint-disable-next-line eslint/no-empty-function, eslint/no-inline-comments
				return new Promise(() => {}) // Never resolves
			}

			const wrapped = withRequestTimeout(stub, 10)
			// oxlint-disable-next-line eslint/no-void
			void wrapped('https://example.com')
			expect(capturedSignal?.aborted).toBe(false)
			vi.advanceTimersByTime(10)
			expect(capturedSignal?.aborted).toBe(true)
		})

		it('combines the caller signal with the timeout signal', () => {
			let capturedSignal: AbortSignal | undefined

			// oxlint-disable-next-line eslint/func-style, typescript/promise-function-async
			const stub = (_input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
				capturedSignal = init?.signal ?? undefined

				// oxlint-disable-next-line eslint/no-empty-function
				return new Promise(() => {})
			}

			const wrapped = withRequestTimeout(stub, 10_000)
			const callerController = new AbortController()
			// oxlint-disable-next-line eslint/no-void
			void wrapped('https://example.com', { signal: callerController.signal })
			callerController.abort()
			expect(capturedSignal?.aborted).toBe(true)
		})
	})
})
