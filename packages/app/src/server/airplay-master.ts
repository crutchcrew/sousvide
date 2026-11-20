import { AIRPLAY_MAX_TTL_SECONDS, type AirplayClaims } from '#/server/auth/airplay-urls'
import { airplayUrls } from '#/server/auth/token-service'

/** The upstream expiry in the path (preferred) or query, when it is a valid Unix second. */
export function upstreamExpiry(url: URL): number | null {
	const expiry =
		/\/expire\/(?<expiry>\d+)(?:\/|$)/u.exec(url.pathname)?.groups?.expiry ??
		url.searchParams.get('expire')

	if (expiry === null || !/^\d+$/u.test(expiry)) {
		return null
	}

	const seconds = Number(expiry)

	return Number.isSafeInteger(seconds) ? seconds : null
}

/** Root-relative receiver URLs work on both a LAN origin and a public origin. */
export function airplayPath(
	{ videoId, exp, name, upstream }: AirplayClaims,
	signature: string,
): string {
	return `/player/${videoId}/airplay/${exp}/${signature}/${name}?u=${encodeURIComponent(upstream)}`
}

/** The master URL for `Playback.airplay`, or null when the upstream URL is already expired. */
export function airplayMaster(
	videoId: string,
	hlsManifestUrl: string,
	now = Date.now(),
): { url: string } | null {
	const nowSec = Math.floor(now / 1000)
	const cap = nowSec + AIRPLAY_MAX_TTL_SECONDS
	const exp = Math.min(upstreamExpiry(new URL(hlsManifestUrl)) ?? cap, cap)

	if (exp <= nowSec) {
		return null
	}

	const claims: AirplayClaims = { videoId, exp, name: 'master.m3u8', upstream: hlsManifestUrl }

	return { url: airplayPath(claims, airplayUrls.sign(claims)) }
}
