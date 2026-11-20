import { createInvariant, type Invariant } from '@crutchcrew/invariant'
import * as v from 'valibot'

import { cached } from '#/server/cache'
import { browse, getChannelInfo } from '#/server/channel'
import { isChannelId, youtube } from '#/server/youtube'

const HOUR = 3_600_000

class HandleNotFoundError extends Error {
	public name = 'HandleNotFoundError'
}

export const handleInvariant: Invariant = createInvariant(HandleNotFoundError)

/**
 * Resolves an `@handle` (without "@") to a channel id, or null when no such channel exists.
 * Misses are not cached (the lookup throws internally) so a newly created handle resolves quickly.
 */
// oxlint-disable-next-line typescript/promise-function-async -- Forward the shared resolver promise.
export function resolveHandle(handle: string): Promise<string | null> {
	return resolveChannelUrl(`@${handle}`)
}

function channelUrl(input: string): string | null {
	const path =
		input.startsWith('/') || input.startsWith('http') ? input : `@${input.replace(/^@/u, '')}`

	try {
		const url = new URL(path.startsWith('@') ? `/${path}` : path, 'https://www.youtube.com')

		if (
			!['youtube.com', 'www.youtube.com', 'm.youtube.com'].includes(url.hostname) ||
			!['http:', 'https:'].includes(url.protocol) ||
			!/^\/(?:@[^/]+|(?:c|user|channel)\/[^/]+)\/?$/u.test(url.pathname)
		) {
			return null
		}

		return `https://www.youtube.com${url.pathname}`
	} catch {
		return null
	}
}

const webUrl = v.pipe(v.string(), v.url())

/* A channel handle resolves to a browse endpoint; a legacy vanity name resolves to a web URL. */
const resolvedPayload = v.object({
	browseId: v.optional(v.string()),
	url: v.optional(webUrl),
})

type ResolvedPayload = v.InferOutput<typeof resolvedPayload>

/** The payload's web URL when it points at a youtube.com page, or null. */
function vanityUrl(payload: ResolvedPayload): string | null {
	if (payload.browseId !== undefined || payload.url === undefined) {
		return null
	}

	const url = new URL(payload.url)

	return ['youtube.com', 'www.youtube.com', 'm.youtube.com'].includes(url.hostname) &&
		url.protocol === 'https:'
		? url.href
		: null
}

async function resolvePayload(url: string, handle: string): Promise<ResolvedPayload> {
	try {
		const endpoint = await browse(async () =>
			// oxlint-disable-next-line unicorn/no-await-expression-member
			(await youtube()).resolveURL(url),
		)

		const parsed = v.safeParse(resolvedPayload, endpoint.payload)

		return parsed.success ? parsed.output : {}
	} catch (error) {
		// InnerTube answers 404 for unknown handles; anything else is a real failure.
		if (error instanceof Error && error.message.includes('status code 404')) {
			throw new HandleNotFoundError(handle)
		}

		throw error
	}
}

export async function resolveChannelUrl(input: string): Promise<string | null> {
	if (isChannelId(input)) {
		try {
			await getChannelInfo(input)

			return input
		} catch (error) {
			if (error instanceof Error && /not (?:found|exist)|404/iu.test(error.message)) {
				return null
			}

			throw error
		}
	}

	const url = channelUrl(input)

	if (url === null) {
		return null
	}

	const handle = url

	try {
		return await cached(`channel:handle:${handle.toLowerCase()}`, 24 * HOUR, async () => {
			const payload = await resolvePayload(url, handle)

			/*
			 * 2026-11-13: a handle that is also a legacy vanity name (`@Justice`) resolves to a web URL
			 * (`youtube.com/Justice`) instead of the channel; resolving that URL once more finds it.
			 */
			const redirect = vanityUrl(payload)
			const { browseId } = redirect === null ? payload : await resolvePayload(redirect, handle)

			handleInvariant(isChannelId(browseId), () => handle)

			return browseId
		})
	} catch (error) {
		if (error instanceof HandleNotFoundError) {
			return null
		}

		throw error
	}
}
