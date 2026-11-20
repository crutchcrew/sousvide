import { upstreamFetch, type UpstreamInit } from './upstream-fetch'

/*
 * Fresh uploads list HLS playlists that answer 404 while the master answers 200, and the
 * relay then fails every media request. Fetching the first variant playlist once tells the document
 * whether the master is worth offering. A thrown error or timeout is `unknown`, so a flaky network
 * never withholds a working master.
 */
const PROBE_TIMEOUT_MS = 3000

type Fetcher = (url: URL, init: UpstreamInit) => Promise<Response>

async function get(fetcher: Fetcher, url: URL, signal: AbortSignal): Promise<Response> {
	const response = await fetcher(url, { method: 'GET', headers: new Headers(), signal })

	return response
}

function firstVariant(master: string, base: URL): URL | null {
	const line = master
		.split('\n')
		.map((item) => item.trim())
		.find((item) => item !== '' && !item.startsWith('#'))

	return line !== undefined && URL.canParse(line, base) ? new URL(line, base) : null
}

export async function probeHlsMaster(
	masterUrl: string,
	fetcher: Fetcher = upstreamFetch,
): Promise<'ok' | 'dead' | 'unknown'> {
	try {
		const base = new URL(masterUrl)
		// One deadline for both fetches: a slow master must not buy the media playlist a second budget.
		const signal = AbortSignal.timeout(PROBE_TIMEOUT_MS)
		const master = await get(fetcher, base, signal)

		if (!master.ok) {
			await master.body?.cancel()

			return 'dead'
		}

		const variant = firstVariant(await master.text(), base)

		if (variant === null) {
			return 'dead'
		}

		const media = await get(fetcher, variant, signal)
		await media.body?.cancel()

		return media.ok ? 'ok' : 'dead'
	} catch {
		return 'unknown'
	}
}
