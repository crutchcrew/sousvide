import type { Playback } from '../playback'

function expirySeconds(value: string | null): number | null {
	if (value === null || !/^\d+$/u.test(value)) {
		return null
	}

	const seconds = Number(value)

	return Number.isSafeInteger(seconds) ? seconds : null
}

/** From an upstream URL (`expire`), or the path of the signed HLS master (`/player/<id>/airplay/<exp>/…`). */
export function urlExpiry(url: string): number | null {
	try {
		// A fixed base keeps root-relative URLs parseable outside the browser.
		const { pathname, searchParams } = new URL(url, 'https://example.invalid')
		const pathExpiry = /\/(?:expire|airplay)\/(?<seconds>[^/]+)\//u.exec(pathname)?.groups?.seconds

		return expirySeconds(pathExpiry ?? searchParams.get('expire'))
	} catch {
		return null
	}
}

export function playbackExpiry(playback: Playback): number | null {
	if (playback.sabr !== null) {
		return urlExpiry(playback.sabr.streamingUrl)
	}

	const { manifest } = playback

	if (manifest.kind === 'url') {
		return urlExpiry(manifest.url)
	}

	let earliest: number | null = null

	// Each track may expire separately, and the XML escapes query separators as &amp;.
	for (const match of manifest.mpd.matchAll(/[?&;]expire=(?<seconds>\d+)(?=[&#;"'<\s]|$)/gu)) {
		const seconds = expirySeconds(match.groups?.seconds ?? null)

		if (seconds !== null && (earliest === null || seconds < earliest)) {
			earliest = seconds
		}
	}

	return earliest
}
