import { describe, expect, it } from 'bun:test'

import { engineTrust } from '#/server/engine'

import { poTokenIgnored } from './engine-reports'

const SECRET = 'f'.repeat(64)

const behind = engineTrust(SECRET)

const fromEngine = { 'x-sousvide-engine': SECRET, 'x-sousvide-probe': '1' }

function post(body: string, headers: Record<string, string>): Request {
	return new Request('http://localhost/api/engine/po-token-ignored', {
		method: 'POST',
		body,
		headers,
	})
}

interface Recorder {
	reported: Uint8Array[]
	report: (token: Uint8Array) => void
}

function recorder(): Recorder {
	const reported: Uint8Array[] = []

	return {
		reported,
		report(token) {
			reported.push(token)
		},
	}
}

async function status(
	request: Request,
	options: Parameters<typeof poTokenIgnored>[1],
): Promise<number> {
	const response = await poTokenIgnored(request, options)

	return response.status
}

describe('poTokenIgnored', () => {
	it('passes the engine’s report on', async () => {
		const { reported, report } = recorder()

		expect(await status(post('AQID', fromEngine), { trust: behind, owned: true, report })).toBe(204)
		expect(reported).toEqual([new Uint8Array([1, 2, 3])])
	})

	it('is not there for anyone else, or while the engine doesn’t own the proxy', async () => {
		const { reported, report } = recorder()
		const forwarded = { 'x-sousvide-engine': SECRET }

		expect(await status(post('AQID', forwarded), { trust: behind, owned: true, report })).toBe(404)
		expect(await status(post('AQID', {}), { trust: behind, owned: true, report })).toBe(404)
		expect(
			await status(post('AQID', fromEngine), { trust: engineTrust(), owned: true, report }),
		).toBe(404)
		expect(await status(post('AQID', fromEngine), { trust: behind, owned: false, report })).toBe(
			404,
		)
		expect(reported).toEqual([])
	})

	it('refuses a body that is not base64url', async () => {
		const { reported, report } = recorder()

		expect(
			await status(post('not base64!', fromEngine), { trust: behind, owned: true, report }),
		).toBe(400)
		expect(reported).toEqual([])
	})
})
