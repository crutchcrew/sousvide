// Runs in its own process because the proxy setting is read once, when `config` loads, and Bun's
// fetch trusts extra certificate authorities only from the environment at startup.
import { stdout, write } from 'bun'
import process from 'node:process'

import { Innertube } from 'youtubei.js'

import { upstreamFetch } from '../../../src/server/upstream-fetch'
import { createClientHolder } from '../../../src/server/youtube'
import { youtubeFetch, youtubeProxyFor } from '../../../src/server/youtube-proxy'

const [mode, port] = process.argv.slice(2)

const base = `https://${mode === 'direct' || mode === 'thirdparty' ? 'localhost' : 'www.youtube.com'}:${port}`

function init(overrides: { method?: string; body?: Uint8Array; signal?: AbortSignal } = {}) {
	return { method: 'GET', headers: new Headers(), signal: AbortSignal.timeout(3000), ...overrides }
}

async function fetchUpstream(path: string, overrides?: Parameters<typeof init>[0]) {
	return upstreamFetch(new URL(`${base}${path}`), init(overrides))
}

async function raw() {
	const gzip = await fetchUpstream('/gzip')
	const bytes = new Uint8Array(await gzip.arrayBuffer())
	const redirect = await fetchUpstream('/redirect')

	const empty = await Promise.all(
		[204, 205, 304].map(async (status) => {
			const response = await fetchUpstream(`/${status}`)

			return [response.status, response.body === null]
		}),
	)

	const head = await fetchUpstream('/head', { method: 'HEAD' })

	const posted = await fetchUpstream('/post', {
		method: 'POST',
		body: new TextEncoder().encode('payload'),
	})

	const sent = JSON.parse(await fetchUpstream('/headers').then(async (response) => response.text()))

	const controller = new AbortController()
	const stream = await fetchUpstream('/stream', { signal: controller.signal })
	const reader = (stream.body ?? new ReadableStream<Uint8Array>()).getReader()
	const first = await reader.read()
	controller.abort(new Error('stop'))

	const aborted = await reader.read().then(
		() => false,
		() => true,
	)

	return {
		bytes: [...bytes],
		encoding: gzip.headers.get('content-encoding'),
		redirect: redirect.status,
		location: redirect.headers.get('location'),
		empty,
		head: head.body === null,
		posted: await posted.text(),
		sent,
		first: new TextDecoder().decode(first.value),
		aborted,
	}
}

/** The fetch InnerTube is given, captured without starting a session against YouTube. */
async function innertube() {
	let injected: typeof fetch | undefined

	Object.defineProperty(Innertube, 'create', {
		async value(options?: Parameters<typeof Innertube.create>[0]) {
			injected = options?.fetch

			return new Promise(() => {
				/* Never settles: only the injected fetch matters. */
			})
		},
	})

	createClientHolder({ retrieve_player: false })
		.get()
		.catch(() => null)

	if (injected === undefined) {
		throw new Error('The holder did not pass a fetch to InnerTube')
	}

	const response = await injected(`${base}/inner`, { signal: AbortSignal.timeout(3000) })

	return { text: await response.text() }
}

const GOOGLE = [
	'https://www.youtube.com/watch',
	'https://i.ytimg.com/vi/x/hq720.jpg',
	'https://rr1---sn-abc.googlevideo.com/videoplayback',
	'https://yt3.ggpht.com/avatar',
	'https://lh3.googleusercontent.com/avatar',
	'https://youtubei.googleapis.com/youtubei/v1/player',
]

const THIRD_PARTY = [
	'https://sponsor.ajay.app',
	'https://returnyoutubedislikeapi.com',
	'https://raw.githubusercontent.com/crutchcrew/sousvide/main/packages/aislist/data/aislist.csv',
	'https://youtube.com.evil.test',
]

function decide(urls: string[]) {
	return urls.map((url) => youtubeProxyFor(url) ?? null)
}

async function decisions() {
	const upstream = await fetchUpstream('/direct')
	const wrapper = await youtubeFetch(`${base}/direct`, { signal: AbortSignal.timeout(3000) })

	return {
		upstream: await upstream.text(),
		wrapper: await wrapper.text(),
		google: decide(GOOGLE),
		thirdParty: decide(THIRD_PARTY),
	}
}

const scenarios = { raw, innertube, decisions }

const result = await scenarios[mode === 'raw' || mode === 'innertube' ? mode : 'decisions']()

await write(stdout, JSON.stringify(result))
