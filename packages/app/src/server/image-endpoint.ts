import { CryptoHasher } from 'bun'

import { invariant } from '@crutchcrew/invariant'
import type { APIRoute } from 'astro'
import { GET as astroGet } from 'astro/assets/endpoint/generic'
import { getConfiguredImageService, imageConfig as declaredImageConfig } from 'astro:assets'

import { fetchWithRedirects, isRemoteAllowed } from 'astro/assets/utils'

import { config } from './config'
import { engineOwns } from './engine'
import { createImageCache } from './image-cache'
import {
	createImageResolver,
	hasOnlyRenderedParams,
	isAllowedTransform,
	transformKey,
} from './image-transform'

const UPSTREAM_TIMEOUT_MS = 10_000

type DeclaredImageConfig = typeof declaredImageConfig

type ResolvedImageConfig = DeclaredImageConfig & {
	service: Extract<DeclaredImageConfig['service'], { entrypoint: string }>
}

/*
 * `astro:assets` declares the image config as written, whose service may split into build and runtime
 * entries, but the module holds the one service resolved for this environment. Narrowed, not copied:
 * the object carries non-enumerable extras the image service reads.
 */
function isResolved(candidate: DeclaredImageConfig): candidate is ResolvedImageConfig {
	return 'entrypoint' in candidate.service
}

function resolvedImageConfig(): ResolvedImageConfig {
	invariant(
		isResolved(declaredImageConfig),
		'The image service is not resolved for this environment',
	)

	return declaredImageConfig
}

const imageConfig = resolvedImageConfig()

/*
 * Behind the engine with `images` (engine/README.md) the engine serves the remote transforms and owns
 * the cache directory, in the same format. The few requests it still sends here (an access token to
 * refresh first) are transformed uncached: two indexes evicting from one directory would each lose
 * track of the other's files.
 */
const cache = engineOwns('images')
	? null
	: createImageCache({ dir: config.imageCacheDir, maxBytes: config.imageCacheBytes })

const resolver = createImageResolver(cache)

// Astro's loader has no timeout of its own, and a stalled upstream would hold the single-flight entry.
const fetchWithTimeout = Object.assign(
	async (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
		const response = await fetch(input, {
			...init,
			signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
		})

		return response
	},
	{ preconnect: fetch.preconnect.bind(fetch) },
)

function etagOf(bytes: Uint8Array): string {
	return `"${new CryptoHasher('sha1').update(bytes).digest('base64url')}"`
}

/**
 * Astro's generic image endpoint with a transform cache in front of it: the same URL parsing, remote
 * allow-list and response headers, plus an allow-list of the sizes the app renders and an on-disk
 * result per transform, so a repeated request does no upstream fetch and no sharp work.
 */
// oxlint-disable-next-line eslint/func-style
export const GET: APIRoute = async (context) => {
	const { request, logger } = context

	try {
		const imageService = await getConfiguredImageService()

		if (!('transform' in imageService)) {
			throw new Error('Configured image service is not a local service')
		}

		const url = new URL(request.url)
		const transform = await imageService.parseURL(url, imageConfig, logger)

		if (transform?.src === undefined || transform.src === '') {
			throw new Error('Incorrect transform returned by `parseURL`')
		}

		const local = !URL.canParse(transform.src)

		if (!local && !isRemoteAllowed(transform.src, imageConfig)) {
			return new Response('Forbidden', { status: 403 })
		}

		if (!hasOnlyRenderedParams(url.searchParams) || !isAllowedTransform(transform, { local })) {
			return new Response('Unsupported image size', { status: 400 })
		}

		// Only the channel banner is local (an /img/usr proxy path); Astro's own endpoint handles it.
		if (local) {
			return await astroGet(context)
		}

		const image = await resolver.resolve(transformKey(transform), async () => {
			const start = performance.now()

			const upstream = await fetchWithRedirects({
				url: transform.src,
				headers: new Headers(),
				imageConfig,
				fetchFn: fetchWithTimeout,
			}).catch(() => null)

			if (upstream === null || !upstream.ok || !isRemoteAllowed(upstream.url, imageConfig)) {
				return null
			}

			const { data, format } = await imageService.transform(
				new Uint8Array(await upstream.arrayBuffer()),
				transform,
				imageConfig,
				logger,
			)

			invariant.log(
				`[image] miss ${transformKey(transform)} ${Math.round(performance.now() - start)}ms ${data.byteLength}B`,
			)

			return { bytes: new Uint8Array(data), format }
		})

		if (image === null) {
			return new Response('Not Found', { status: 404 })
		}

		return new Response(image.bytes, {
			status: 200,
			headers: {
				'Content-Type': `image/${image.format}`,
				'Cache-Control': 'public, max-age=31536000',
				'Content-Length': String(image.bytes.byteLength),
				ETag: etagOf(image.bytes),
				Date: new Date().toUTCString(),
			},
		})
	} catch (error) {
		logger.error(`Could not process image request: ${String(error)}`)

		return new Response('Internal Server Error', { status: 500 })
	}
}
