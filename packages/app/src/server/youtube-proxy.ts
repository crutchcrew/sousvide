import { config } from './config'
import { overlapsRotation, rotationMark, rotationSettled } from './youtube-proxy-rotation'

/** The hosts whose requests leave through `SOUSVIDE_YOUTUBE_PROXY`; everything else stays direct. */
const GOOGLE_HOSTS = [
	'youtube.com',
	'googlevideo.com',
	'ytimg.com',
	'ggpht.com',
	'googleusercontent.com',
	'googleapis.com',
	// InnerTube can load its BotGuard interpreter from Google's static host.
	'gstatic.com',
	'google.com',
]

/** All Google traffic must share the address that requested the media URLs. */
export function youtubeProxyFor(input: RequestInfo | URL): string | undefined {
	if (config.youtubeProxy === undefined) {
		return undefined
	}

	const url = new URL(input instanceof Request ? input.url : input)

	return GOOGLE_HOSTS.some((host) => url.hostname === host || url.hostname.endsWith(`.${host}`))
		? config.youtubeProxy
		: undefined
}

/**
 * Sends a request through the proxy around its changes of address. The proxy has no connection while
 * it changes and drops every open one, so a request waits for a rotation in flight, and goes out once
 * more when a rotation cut it off before it had an answer.
 */
export async function acrossRotation(
	send: () => Promise<Response>,
	signal?: AbortSignal | null,
): Promise<Response> {
	await rotationSettled(signal)
	const mark = rotationMark()

	try {
		return await send()
	} catch (error) {
		if (signal?.aborted === true || !overlapsRotation(mark)) {
			throw error
		}

		await rotationSettled(signal)

		return send()
	}
}

/** Injected into both InnerTube clients, and used by image and RSS loaders. */
export async function youtubeFetch(
	input: RequestInfo | URL,
	init?: RequestInit,
): Promise<Response> {
	const proxy = youtubeProxyFor(input)

	if (proxy === undefined) {
		return fetch(input, init)
	}

	return acrossRotation(
		// A `Request` can be sent only once: each try sends a copy.
		async () => fetch(input instanceof Request ? input.clone() : input, { ...init, proxy }),
		init?.signal,
	)
}
