import { type } from 'arktype'

import { playerInvariant } from '#/features/player/errors'

import { playbackInnertube } from './innertube'

const drmLicenseResponse = type({ license: 'string' })

/**
 * Widevine license exchange. Shaka sends the raw challenge; InnerTube wants it wrapped in JSON
 * (`get_drm_license`) and answers with a base64 license.
 */
export async function exchangeLicense(
	videoId: string,
	drmParams: string,
	challenge: Uint8Array,
): Promise<Uint8Array<ArrayBuffer>> {
	const innertube = await playbackInnertube()

	const response = await innertube.actions.execute('/player/get_drm_license', {
		cpn: crypto.randomUUID().replaceAll('-', '').slice(0, 12),
		// YouTube hands out `drmParams` percent-encoded and wants them decoded here (as the browser
		// player did); the license URL's own encoding is already undone by `searchParams.get`.
		drmParams: decodeURIComponent(drmParams),
		drmSystem: 'DRM_SYSTEM_WIDEVINE',
		drmVideoFeature: 'DRM_VIDEO_FEATURE_SDR',
		licenseRequest: challenge.toBase64(),
		sessionId: Array.from({ length: 16 }, () => Math.floor(Math.random() * 36).toString(36)).join(
			'',
		),
		videoId,
		parse: false,
	})

	const wrapped = drmLicenseResponse(response.data)
	playerInvariant(!(wrapped instanceof type.errors), 'Invalid DRM license response')
	playerInvariant(wrapped.license, 'The license response has no license')

	return Uint8Array.fromBase64(wrapped.license)
}
