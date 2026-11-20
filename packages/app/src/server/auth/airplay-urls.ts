import { createSigner, type SignedClaims } from './signed-urls'

/** The longest an AirPlay receiver URL stays valid, capped by the upstream expiry. */
export const AIRPLAY_MAX_TTL_SECONDS = 6 * 60 * 60

export const AIRPLAY_NAMES = [
	'master.m3u8',
	'media.m3u8',
	'seg.ts',
	'seg.mp4',
	'seg.m4s',
	'seg.bin',
] as const

export type AirplayName = (typeof AIRPLAY_NAMES)[number]

export interface AirplayClaims {
	videoId: string
	exp: number
	name: AirplayName
	upstream: string
}

export interface AirplayUrls {
	/** The signature for `claims`; the caller has already clamped `exp`. */
	sign: (claims: AirplayClaims) => string
	/** True for an unexpired signature made with any configured secret. */
	verify: (claims: AirplayClaims, signature: string) => boolean
}

function claimsFor({ videoId, exp, name, upstream }: AirplayClaims): SignedClaims {
	return { exp, values: ['v1', videoId, exp, name, upstream] }
}

export async function createAirplayUrls({
	secrets,
	now = () => Date.now(),
}: {
	secrets: readonly string[]
	now?: () => number
}): Promise<AirplayUrls> {
	const signer = await createSigner({
		secrets,
		info: 'sousvide airplay v1',
		maxTtlSeconds: AIRPLAY_MAX_TTL_SECONDS,
	})

	return {
		sign: (claims) => signer.sign(claimsFor(claims)),
		verify: (claims, signature) =>
			signer.verify(claimsFor(claims), signature, Math.floor(now() / 1000)),
	}
}
