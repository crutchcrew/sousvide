/** A proxy rotation that succeeds, for specs of what starts over after one. */

import { expect, spyOn } from 'bun:test'

import { Utils } from 'youtubei.js'

import { render } from '#/server/metrics'
import { createProxyRotation } from '#/server/youtube-proxy-rotation'

/** A `typeof fetch` stand-in: Bun's type also wants its `preconnect` static. */
export function stubFetch(handler: () => Promise<Response>): typeof fetch {
	return Object.assign(handler, { preconnect: fetch.preconnect })
}

/** What youtubei.js throws when Google refuses the address with its "Sorry..." page. */
export function sorryError(): Error {
	return new Utils.InnertubeError(
		'Request to https://www.youtube.com/youtubei/v1/search failed with status code 403',
		'<html><head><title>Sorry...</title></head><body></body></html>',
	)
}

/** Gets the proxy a new address, so everything registered with `onProxyRotation` runs. */
export async function rotateProxy(): Promise<void> {
	const fetcher = spyOn(globalThis, 'fetch').mockImplementation(
		stubFetch(async () => new Response('new address')),
	)

	try {
		expect(await createProxyRotation({ url: 'http://proxy.test/rotate' })('spec')).toBe(true)
	} finally {
		fetcher.mockRestore()
	}
}

export const HOOK = 'http://proxy.test/rotate'

export function respond(factory: () => Response): typeof fetch {
	return stubFetch(async () => factory())
}

export function count(result: string): number {
	const line = render()
		.split('\n')
		.find((row) => row.startsWith(`sousvide_youtube_proxy_rotations_total{result="${result}"}`))

	return Number(line?.split(' ').at(-1) ?? 0)
}
