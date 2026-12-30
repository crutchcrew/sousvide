import { afterEach, beforeEach, describe, expect, it, mock, setSystemTime, spyOn } from 'bun:test'

import { invariant } from '@crutchcrew/invariant'

import { render } from '#/server/metrics'
import { rotateProxy } from '#tests/helpers/proxy-rotation'

import { createBotGuardWindow, mintPoToken, reportIgnoredToken } from './po-token'

type MinterFactory = NonNullable<Parameters<typeof mintPoToken>[1]>

describe('createBotGuardWindow', () => {
	it('lets a load listener remove itself through its window receiver', async () => {
		const window = await createBotGuardWindow()

		try {
			window.eval(
				"addEventListener('load', function f() { this.removeEventListener('load', f); globalThis.removed = true })",
			)

			expect(() => window.dispatchEvent(new window.Event('load'))).not.toThrow()
			expect(window).toMatchObject({ removed: true })
		} finally {
			window.close()
		}
	})

	it('lets the global proxy register an event listener', async () => {
		const window = await createBotGuardWindow()

		try {
			expect(window.eval('this')).toBe(window)
			expect(() =>
				window.eval(
					"this.addEventListener('botguard-proxy', function () { globalThis.received = true })",
				),
			).not.toThrow()
			window.dispatchEvent(new window.Event('botguard-proxy'))
			expect(window).toMatchObject({ received: true })
		} finally {
			window.close()
		}
	})

	it('ignores cold-start reports before any minter has issued tokens', () => {
		const metrics = render()

		for (let count = 0; count < 3; count += 1) {
			reportIgnoredToken(new Uint8Array([1]))
		}

		expect(render()).toBe(metrics)
	})

	describe('ignored PO tokens', () => {
		let window: Awaited<ReturnType<typeof createBotGuardWindow>> | null = null
		const minters: Awaited<ReturnType<MinterFactory>>[] = []
		let clock = Date.UTC(2030, 0, 1)
		let token = ''
		let tokenBytes = new Uint8Array()

		let factory: ReturnType<typeof mock<MinterFactory>> | null = null

		beforeEach(async () => {
			clock += 20 * 60_000
			setSystemTime(clock)
			const botguardWindow = await createBotGuardWindow()
			window = botguardWindow
			minters.length = 0
			factory = mock(async () => {
				const minter = {
					mint: () => new Uint8Array([251, 255, minters.length, 1]),
					expiresAt: Date.now() + 60 * 60_000,
					window: botguardWindow,
					shutdown: mock(() => {
						/* Count shutdowns without closing the shared test window. */
					}),
				}

				minters.push(minter)

				// Match asynchronous BotGuard setup without contacting YouTube.
				await Promise.resolve()

				return minter
			})
			spyOn(invariant, 'warn').mockImplementation(() => {
				/* Capture recovery warnings without writing test output. */
			})
			token = await mintPoToken('video', factory)
			tokenBytes = Uint8Array.fromBase64(token, { alphabet: 'base64url' })
		})

		afterEach(() => {
			for (const minter of minters) {
				minter.expiresAt = 0
			}

			window?.close()
			setSystemTime()
			spyOn(invariant, 'warn').mockRestore()
		})

		it('ignores tokens not issued by the current minter', async () => {
			for (let count = 0; count < 3; count += 1) {
				reportIgnoredToken(new Uint8Array([99]))
			}

			await mintPoToken('video', factory ?? undefined)
			expect(factory).toHaveBeenCalledTimes(1)
			expect(invariant.warn).not.toHaveBeenCalled()
		})

		it('ignores tokens issued by a previous minter', async () => {
			const previousToken = tokenBytes
			const [previous] = minters
			previous.expiresAt = 0
			await mintPoToken('video', factory ?? undefined)

			for (let count = 0; count < 3; count += 1) {
				reportIgnoredToken(previousToken)
			}

			await mintPoToken('video', factory ?? undefined)
			expect(factory).toHaveBeenCalledTimes(2)
			expect(invariant.warn).not.toHaveBeenCalled()
		})

		it('forgets tokens older than the last 1024 issued', async () => {
			const [minter] = minters
			let serial = 0
			minter.mint = () => {
				serial += 1

				return new TextEncoder().encode(`${serial}`)
			}

			await Promise.all(
				Array.from({ length: 1024 }, async () => {
					await mintPoToken('video', factory ?? undefined)
				}),
			)

			for (let count = 0; count < 3; count += 1) {
				reportIgnoredToken(tokenBytes)
			}

			await mintPoToken('video', factory ?? undefined)
			expect(factory).toHaveBeenCalledTimes(1)
			expect(invariant.warn).not.toHaveBeenCalled()
		})

		it('recreates after three reports in a rolling two-minute window', async () => {
			const startedAt = Date.now()

			const ignoredBefore = Number(
				/sousvide_po_token_ignored_total (?<count>\d+)/u.exec(render())?.groups?.count ?? 0,
			)

			reportIgnoredToken(tokenBytes)
			reportIgnoredToken(tokenBytes)
			await mintPoToken('video', factory ?? undefined)
			expect(factory).toHaveBeenCalledTimes(1)

			setSystemTime(startedAt + 120_001)
			reportIgnoredToken(tokenBytes)
			reportIgnoredToken(tokenBytes)
			await mintPoToken('video', factory ?? undefined)
			expect(factory).toHaveBeenCalledTimes(1)

			setSystemTime(startedAt + 240_001)
			reportIgnoredToken(tokenBytes)
			expect(minters[0]?.expiresAt).toBe(0)
			await mintPoToken('video', factory ?? undefined)
			expect(factory).toHaveBeenCalledTimes(2)
			expect(minters[0]?.shutdown).toHaveBeenCalledTimes(1)
			expect(invariant.warn).toHaveBeenCalledTimes(1)
			expect(invariant.warn).toHaveBeenCalledWith(
				'[po-token] googlevideo ignores the minted tokens; recreating the minter',
			)
			expect(render()).toContain(`sousvide_po_token_ignored_total ${ignoredBefore + 5}\n`)
		})

		it('allows at most one invalidation per ten minutes and discards cooldown reports', async () => {
			const startedAt = Date.now()
			reportIgnoredToken(tokenBytes)
			reportIgnoredToken(tokenBytes)
			reportIgnoredToken(tokenBytes)
			token = await mintPoToken('video', factory ?? undefined)
			tokenBytes = Uint8Array.fromBase64(token, { alphabet: 'base64url' })

			setSystemTime(startedAt + 599_999)
			reportIgnoredToken(tokenBytes)
			reportIgnoredToken(tokenBytes)
			reportIgnoredToken(tokenBytes)
			await mintPoToken('video', factory ?? undefined)
			expect(factory).toHaveBeenCalledTimes(2)
			expect(invariant.warn).toHaveBeenCalledTimes(1)

			setSystemTime(startedAt + 600_000)
			reportIgnoredToken(tokenBytes)
			reportIgnoredToken(tokenBytes)
			await mintPoToken('video', factory ?? undefined)
			expect(factory).toHaveBeenCalledTimes(2)
			reportIgnoredToken(tokenBytes)
			expect(minters[1]?.expiresAt).toBe(0)
			expect(invariant.warn).toHaveBeenCalledTimes(2)
			await mintPoToken('video', factory ?? undefined)
			expect(factory).toHaveBeenCalledTimes(3)
		})

		it('builds a new minter once the proxy has a new address', async () => {
			await rotateProxy()

			await mintPoToken('video', factory ?? undefined)
			expect(factory).toHaveBeenCalledTimes(2)
		})

		it('drops the minter of the old address at once, also when a new one fails', async () => {
			await rotateProxy()
			expect(minters[0]?.shutdown).toHaveBeenCalledTimes(1)

			const failure = new Error('BotGuard unavailable')
			factory?.mockRejectedValueOnce(failure)
			expect(await mintPoToken('video', factory ?? undefined).catch((error) => error)).toBe(failure)

			// A rotation also ends the wait after a failure.
			await rotateProxy()
			expect(await mintPoToken('video', factory ?? undefined)).toBeString()
		})

		it('discards a minter that was still being built when the address changed', async () => {
			await rotateProxy()
			const created = minters.length
			const { promise, resolve } = Promise.withResolvers<null>()
			const build = factory?.getMockImplementation()

			factory?.mockImplementationOnce(async () => {
				await promise

				if (build === undefined) {
					throw new Error('The factory has no implementation')
				}

				return build()
			})

			const minted = mintPoToken('video', factory ?? undefined)
			await rotateProxy()
			resolve(null)

			expect(await minted).toBeString()
			expect(minters).toHaveLength(created + 2)
			expect(minters[created]?.shutdown).toHaveBeenCalledTimes(1)
			expect(minters[created + 1]?.shutdown).not.toHaveBeenCalled()
		})

		it('keeps minting with the previous minter if recreation fails', async () => {
			reportIgnoredToken(tokenBytes)
			reportIgnoredToken(tokenBytes)
			reportIgnoredToken(tokenBytes)
			factory?.mockRejectedValueOnce(new Error('BotGuard unavailable'))
			expect(await mintPoToken('video', factory ?? undefined)).toBe(token)
			expect(minters[0]?.shutdown).not.toHaveBeenCalled()
			await mintPoToken('video', factory ?? undefined)
			expect(factory).toHaveBeenCalledTimes(3)
			expect(minters[0]?.shutdown).toHaveBeenCalledTimes(1)
		})
	})
})
