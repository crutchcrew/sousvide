import { describe, expect, it } from 'bun:test'

import type { APIContext } from 'astro'
import { AstroErrorData } from 'astro/errors'

import { apiContextStub } from '#tests/setup/astro'

import { closedResponse } from './client-address'

const missingAddress = AstroErrorData.ClientAddressNotAvailable.message('@astrojs/node')

/* What the Node adapter hands over when Bun lost the reset socket's `remoteAddress`. */
function withoutAddress(signal?: AbortSignal, overrides: Partial<APIContext> = {}): APIContext {
	const context = apiContextStub(
		new Request('http://localhost/api/v1/trending', { signal }),
		overrides,
	)

	Object.defineProperty(context, 'clientAddress', {
		get() {
			const error = new Error(missingAddress)
			error.name = AstroErrorData.ClientAddressNotAvailable.name

			throw error
		},
	})

	return context
}

describe('closedResponse', () => {
	it('answers a request the client already closed with an empty 499', async () => {
		const response = closedResponse(withoutAddress(AbortSignal.abort()))

		expect({ status: response?.status, body: await response?.text() }).toEqual({
			status: 499,
			body: '',
		})
	})

	it('leaves an open request to fail where a limit reads its address, rather than serve it unkeyed', () => {
		expect(closedResponse(withoutAddress())).toBeNull()
	})

	it('rethrows any other error from reading the address', () => {
		const context = apiContextStub(
			new Request('http://localhost/api/v1/trending', { signal: AbortSignal.abort() }),
		)

		Object.defineProperty(context, 'clientAddress', {
			get() {
				throw new TypeError('adapter failure')
			},
		})

		expect(() => closedResponse(context)).toThrow('adapter failure')
	})

	it('lets a closed request through when its address is known', () => {
		const context = apiContextStub(
			new Request('http://localhost/api/v1/trending', { signal: AbortSignal.abort() }),
		)

		expect(closedResponse(context)).toBeNull()
	})

	it('leaves a prerendered page alone, which has no address by design', () => {
		const prerendered = withoutAddress(AbortSignal.abort(), { isPrerendered: true })

		expect(closedResponse(prerendered)).toBeNull()
	})
})
