import { config } from './config'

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

/** Injected into both InnerTube clients, and used by image and RSS loaders. */
export async function youtubeFetch(
	input: RequestInfo | URL,
	init?: RequestInit,
): Promise<Response> {
	const proxy = youtubeProxyFor(input)

	return proxy === undefined ? fetch(input, init) : fetch(input, { ...init, proxy })
}
