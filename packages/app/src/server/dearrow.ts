import { CryptoHasher } from 'bun'

import { invariant } from '@crutchcrew/invariant'
import { type } from 'arktype'

import { cachedFor } from './cache'
import { config } from './config'
import { readBounded } from './guard-body'

/** An answer is about 20 KB; the cap only protects us from a misbehaving mirror. */
const MAX_BYTES = 1024 * 1024

const TIMEOUT_MS = 1500

const FOUND_TTL_MS = 60 * 60_000

const EMPTY_TTL_MS = 15 * 60_000

const BACKOFF_MS = 5 * 60_000

/** Requests at once, instance-wide: a page of cards has a different prefix for nearly every video. */
const CONCURRENCY = 6

/** Characters of the SHA-256 hex digest sent to the server: the API returns every video sharing them. */
const HASH_PREFIX_LENGTH = 4

/**
 * DeArrow being unreachable is service-wide, like SponsorBlock: while this is in the future, nothing
 * touches the network and only answers already cached are used.
 */
let downUntil = 0

let running = 0

const waiting: { prefix: string; start: () => void }[] = []

/** The prefixes a lookup without a budget waits for: they go ahead of the others in `waiting`. */
const urgent = new Set<string>()

const submission = { original: 'boolean', votes: 'number', locked: 'boolean' } as const

const responseSchema = type({
	'[string]': {
		titles: type({ ...submission, title: 'string' }).array(),
		// The original thumbnail has no time.
		thumbnails: type({ ...submission, 'timestamp?': 'number | null' }).array(),
		'casualVotes?': type({ id: 'string', count: 'number', title: 'string | null' }).array(),
	},
})

type VideoEntry = (typeof responseSchema.infer)[string]

export interface DeArrowBranding {
	/** The voted title, or null to keep the original. */
	title: string | null
	/** The time in seconds of the voted thumbnail's frame, or null to keep the original. */
	thumbnailTime: number | null
	/** Votes to keep the original in casual mode, each with the title it was cast on. */
	casualVotes: { id: string; count: number; title: string | null }[]
}

type BrandingByVideo = ReadonlyMap<string, DeArrowBranding>

function hashPrefix(videoId: string): string {
	return new CryptoHasher('sha256').update(videoId).digest('hex').slice(0, HASH_PREFIX_LENGTH)
}

/**
 * Submissions come best first, but a downvoted one isn't trusted unless it is locked. When the best
 * trusted one is the original, voters prefer it to every replacement below it.
 */
function pick<T extends { original: boolean; votes: number; locked: boolean }>(
	submissions: readonly T[],
): T | undefined {
	const best = submissions.find(({ locked, votes }) => locked || votes >= 0)

	return best?.original === true ? undefined : best
}

/** Null when nothing was voted for the video, which is most of an answer. */
function toBranding({ titles, thumbnails, casualVotes = [] }: VideoEntry): DeArrowBranding | null {
	// A `>` before a word tells DeArrow's own title formatter to leave the word alone.
	const title = (pick(titles)?.title ?? '').replaceAll(/(?<=^|\s)>(?=\S)/gu, '').trim()

	const thumbnailTime = pick(thumbnails)?.timestamp ?? null

	if (title === '' && thumbnailTime === null && casualVotes.length === 0) {
		return null
	}

	return {
		title: title === '' ? null : title,
		thumbnailTime,
		casualVotes: casualVotes.map(({ id, count, title: votedTitle }) => ({
			id,
			count,
			title: votedTitle,
		})),
	}
}

/**
 * Runs a request once one of the `CONCURRENCY` slots is free. The limit sits here rather than on the
 * lookups because the cache refreshes a stale answer in the background, after its lookup returned.
 * Who goes next is decided when a slot frees up: an urgent lookup may share the request that a list
 * has already queued.
 */
async function inTurn<T>(prefix: string, request: () => Promise<T>): Promise<T> {
	if (running < CONCURRENCY) {
		running += 1
	} else {
		await new Promise<void>((start) => {
			waiting.push({ prefix, start })
		})
	}

	try {
		return await request()
	} finally {
		const first = waiting.findIndex((queued) => urgent.has(queued.prefix))
		const next = waiting.splice(Math.max(0, first), 1).at(0)

		// The slot passes straight to the next in line, so `running` stays at the limit.
		if (next === undefined) {
			running -= 1
		} else {
			next.start()
		}
	}
}

async function fetchPrefix(baseUrl: string, prefix: string): Promise<BrandingByVideo> {
	const response = await fetch(`${baseUrl}/api/branding/${prefix}`, {
		headers: { accept: 'application/json', 'user-agent': 'sousvide' },
		signal: AbortSignal.timeout(TIMEOUT_MS),
	})

	if (!response.ok) {
		await response.body?.cancel()
	}

	// 404 is the API's way of saying it knows no video under this prefix.
	if (response.status === 404) {
		return new Map()
	}

	invariant(response.ok, () => `DeArrow ${response.status}`)

	const body: unknown = JSON.parse(new TextDecoder().decode(await readBounded(response, MAX_BYTES)))
	const parsed = responseSchema(body)
	invariant(!(parsed instanceof type.errors), 'DeArrow unexpected shape')

	return new Map(
		Object.entries(parsed).flatMap(([videoId, entry]) => {
			const branding = toBranding(entry)

			return branding === null ? [] : [[videoId, branding] as const]
		}),
	)
}

/**
 * One prefix's answer, cached whole: it covers every video under the prefix, also those it has nothing
 * for, in a single entry of the shared cache. It is asked again sooner when a video of this lookup has
 * nothing yet. The backoff lives in the loader because a background refresh fails without the caller
 * noticing.
 */
async function lookupPrefix(
	baseUrl: string,
	prefix: string,
	videoIds: readonly string[],
): Promise<BrandingByVideo> {
	try {
		return await cachedFor(
			`dearrow:${baseUrl}:${prefix}`,
			(answer) => (videoIds.every((id) => answer.has(id)) ? FOUND_TTL_MS : EMPTY_TTL_MS),
			async () =>
				inTurn(prefix, async () => {
					invariant(Date.now() >= downUntil, 'DeArrow is backing off')

					try {
						return await fetchPrefix(baseUrl, prefix)
					} catch (error) {
						invariant.warn('[dearrow]', prefix, error)
						downUntil = Date.now() + BACKOFF_MS

						throw error
					}
				}),
		)
	} catch {
		return new Map()
	}
}

/** Waits for `work`, but not longer than `budgetMs`. */
async function settledWithin(work: Promise<unknown>, budgetMs: number): Promise<void> {
	const deadline = Promise.withResolvers<true>()
	const timer = setTimeout(deadline.resolve, budgetMs, true)

	try {
		await Promise.race([work, deadline.promise])
	} finally {
		clearTimeout(timer)
	}
}

/**
 * The titles and thumbnails DeArrow users voted for, by video ID, read-only and server-side: only
 * four-character hash prefixes leave the server, one request each. A video without any is absent from
 * the result, and so is one whose lookup failed: a failure pauses lookups for five minutes and never
 * throws. An empty `baseUrl` disables the feature without a request.
 *
 * With `budgetMs`, for a list, it answers by then with what is in. The other lookups go on into the
 * cache. Without it the lookups go ahead of the lists' ones.
 */
export async function getDeArrowBranding(
	videoIds: readonly string[],
	baseUrl = config.dearrowUrl,
	budgetMs?: number,
): Promise<Map<string, DeArrowBranding>> {
	if (baseUrl === '') {
		return new Map()
	}

	const prefixes = [...Map.groupBy(new Set(videoIds), hashPrefix)]

	const answers = new Map<string, BrandingByVideo>()

	const lookups = Promise.all(
		prefixes.map(async ([prefix, ids]) => {
			if (budgetMs === undefined) {
				urgent.add(prefix)
			}

			answers.set(prefix, await lookupPrefix(baseUrl, prefix, ids))

			if (budgetMs === undefined) {
				urgent.delete(prefix)
			}
		}),
	)

	await (budgetMs === undefined ? lookups : settledWithin(lookups, budgetMs))

	return new Map(
		prefixes.flatMap(([prefix, ids]) =>
			ids.flatMap((id) => {
				const branding = answers.get(prefix)?.get(id)

				return branding ? [[id, branding] as const] : []
			}),
		),
	)
}
