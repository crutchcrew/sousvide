import type { AirplayClaims } from '../auth/airplay-urls'
import type { SignedClaims } from '../auth/signed-urls'
import { airplayUrls, invidiousMediaSigner } from '../auth/token-service'
import { isVideoId } from '../youtube'

const TTL = 21_600

const BUCKET = 10_800

const OMIT = ['host', 'svv', 'sve', 'svu', 'svs', 'local', 'region', 'title']

const MEDIA_HOST = /^rr[\w-]*\.googlevideo\.com$/u

function vpClaims(url: URL): SignedClaims {
	const params = url.searchParams
	const exp = Number(params.get('sve'))

	return {
		exp,
		values: [
			'v1',
			'vp',
			params.get('svv') ?? '',
			exp,
			params.get('host') ?? '',
			params.get('itag') ?? '',
			params.get('id') ?? '',
			params.get('sig') ?? params.get('signature') ?? '',
			params.get('svu') ?? '',
		],
	}
}

export function videoplaybackUrl(
	origin: string,
	{
		upstreamUrl,
		videoId,
		userId,
		now = Math.floor(Date.now() / 1000),
	}: {
		upstreamUrl: string
		videoId: string
		userId?: string
		now?: number
	},
): string {
	const upstream = new URL(upstreamUrl)

	if (
		!MEDIA_HOST.test(upstream.hostname) ||
		upstream.protocol !== 'https:' ||
		upstream.pathname !== '/videoplayback' ||
		upstream.port ||
		upstream.username ||
		upstream.password
	) {
		throw new Error('Invalid media URL')
	}

	const url = new URL('/videoplayback', origin)
	url.search = upstream.search

	for (const key of OMIT) {
		url.searchParams.delete(key)
	}

	const expire = Number(upstream.searchParams.get('expire'))

	if (!Number.isSafeInteger(expire) || expire <= now) {
		throw new Error('Expired media URL')
	}

	url.searchParams.set('host', upstream.hostname)
	url.searchParams.set('svv', videoId)
	url.searchParams.set('sve', String(Math.min(expire, now + TTL)))

	if (userId !== undefined && userId !== '') {
		url.searchParams.set('svu', userId)
	}

	url.searchParams.set('svs', invidiousMediaSigner.sign(vpClaims(url)))

	return url.href
}

interface VerifiedPlayback {
	upstream: URL
	videoId: string
	userId?: string
}

export function verifyVideoplayback(
	url: URL,
	now = Math.floor(Date.now() / 1000),
): VerifiedPlayback | null {
	const params = url.searchParams
	const videoId = params.get('svv') ?? undefined
	const host = params.get('host') ?? ''

	if (
		!isVideoId(videoId) ||
		!MEDIA_HOST.test(host) ||
		(params.get('itag') ?? '') === '' ||
		(params.get('id') ?? '') === ''
	) {
		return null
	}

	for (const key of params.keys()) {
		if (params.getAll(key).length !== 1) {
			return null
		}
	}

	if (!invidiousMediaSigner.verify(vpClaims(url), params.get('svs') ?? '', now)) {
		return null
	}

	const upstream = new URL(`https://${host}/videoplayback`)
	upstream.search = url.search

	for (const key of OMIT) {
		upstream.searchParams.delete(key)
	}

	const userId = params.get('svu') ?? undefined

	const result: VerifiedPlayback = { upstream, videoId }

	if (userId !== undefined) {
		result.userId = userId
	}

	return result
}

function dashClaims(videoId: string, exp: number): SignedClaims {
	return { exp, values: ['v1', 'dash', videoId, exp] }
}

export function dashManifestUrl(origin: string, videoId: string, exp: number): string {
	return new URL(
		`/api/manifest/dash/id/${videoId}/${exp}/${invidiousMediaSigner.sign(dashClaims(videoId, exp))}`,
		origin,
	).href
}

// oxlint-disable-next-line eslint/max-params -- Compatibility helper includes an injectable clock after the signed path claims.
export function verifyDashManifest(
	videoId: string,
	exp: number,
	sig: string,
	now = Math.floor(Date.now() / 1000),
): boolean {
	return isVideoId(videoId) && invidiousMediaSigner.verify(dashClaims(videoId, exp), sig, now)
}

// oxlint-disable-next-line eslint/max-params -- Matches the signed manifest URL API in the implementation brief.
export function hlsMasterUrl(
	origin: string,
	videoId: string,
	upstream: string,
	exp: number,
): string {
	const sig = airplayUrls.sign({ videoId, exp, name: 'master.m3u8', upstream })

	return new URL(hlsResourcePath({ videoId, exp, name: 'master.m3u8', upstream }, sig), origin).href
}

export function hlsResourcePath(
	{ videoId, exp, name, upstream }: AirplayClaims,
	sig: string,
): string {
	const u64 = new TextEncoder()
		.encode(upstream)
		.toBase64({ alphabet: 'base64url', omitPadding: true })

	return `/api/manifest/hls_variant/${videoId}/${exp}/${sig}/${u64}/${name === 'master.m3u8' ? 'index.m3u8' : name}`
}

function auxClaims(url: URL): SignedClaims {
	const unsigned = new URL(url)
	unsigned.searchParams.delete('sigh')

	return {
		exp: Number(url.searchParams.get('sve')),
		values: [
			'v1',
			'aux',
			unsigned.pathname.startsWith('/sb/')
				? unsigned.pathname.replace(/\/M(?:\d+|\$M)\.jpg$/u, '/M$M.jpg')
				: unsigned.pathname,
			unsigned.search,
		],
	}
}

export function auxUrl(origin: string, path: string, now = Math.floor(Date.now() / 1000)): string {
	const url = new URL(path, origin)
	url.searchParams.set('sve', String((Math.floor(now / BUCKET) + 2) * BUCKET))
	url.searchParams.set('sigh', invidiousMediaSigner.sign(auxClaims(url)))

	return url.href
}

export function verifyAuxUrl(url: URL, now = Math.floor(Date.now() / 1000)): boolean {
	return (
		url.searchParams.getAll('sve').length === 1 &&
		url.searchParams.getAll('sigh').length === 1 &&
		invidiousMediaSigner.verify(auxClaims(url), url.searchParams.get('sigh') ?? '', now)
	)
}

export function storyboardUrl(origin: string, source: string, now?: number): string {
	const url = new URL(source)

	if (!/^i\d?\.ytimg\.com$/u.test(url.hostname) || !url.pathname.startsWith('/sb/')) {
		throw new Error('Invalid storyboard URL')
	}

	const path = new URL(`/sb/${url.hostname.split('.')[0]}/${url.pathname.slice(4)}`, origin)
	path.search = url.search
	/* Keep YouTube's sigh separate from our signature. */
	const sigh = path.searchParams.get('sigh')
	path.searchParams.delete('sigh')

	if (sigh !== null) {
		path.searchParams.set('sbsigh', sigh)
	}

	return auxUrl(origin, path.pathname + path.search, now)
}
