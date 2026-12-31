// oxlint-disable eslint/max-lines

import { invariant } from '@crutchcrew/invariant'
import { type } from 'arktype'
import { Innertube, Utils, YTNodes, type Helpers } from 'youtubei.js'

import { captureResponse } from './canary-response'
import type { VideoType } from './db/schema/youtube'
import { youtubeFetch } from './youtube-proxy'
import { onProxyRotation } from './youtube-proxy-rotation'

/**
 * YouTube refuses the request and asks for a sign-in. `botCheck` says whether it is the bot check,
 * where the server's address is flagged: only that one is worth a new address.
 */
export class YoutubeBlockedError extends Error {
	public name = 'YoutubeBlockedError'

	public readonly botCheck: boolean

	public constructor(reason?: string, botCheck = true) {
		super(reason)
		this.botCheck = botCheck
	}
}

/** Age gates carry video details; bot checks do not. */
export function isBotCheck(status: string | undefined, hasDetails: boolean): boolean {
	return status === 'LOGIN_REQUIRED' && !hasDetails
}

/** YouTube's wording for its bot check. Both InnerTube clients ask in English. */
const BOT_CHECK_REASON = /not a bot/iu

/** Refused with the same status whatever the address: a private video, and an age gate. */
const OTHER_SIGN_IN_REASON = /private|your age/iu

const MAX_UNRECOGNISED_REASONS = 20

const unrecognisedReasons = new Set<string>()

/**
 * Whether the reason of a `LOGIN_REQUIRED` refusal without video details is the bot check's. A
 * private video looks the same apart from its reason, and it would be refused from any address. A
 * reason that is neither is logged once, so a change of YouTube's wording does not go unnoticed.
 */
export function isBotCheckReason(reason?: string): boolean {
	if (reason !== undefined && BOT_CHECK_REASON.test(reason)) {
		return true
	}

	const text = reason ?? ''

	if (
		!OTHER_SIGN_IN_REASON.test(text) &&
		!unrecognisedReasons.has(text) &&
		unrecognisedReasons.size < MAX_UNRECOGNISED_REASONS
	) {
		unrecognisedReasons.add(text)
		invariant.warn(
			`[youtube] sign-in required without the bot check's wording: ${JSON.stringify(text)}`,
		)
	}

	return false
}

const SORRY_PAGE = type(/<title>Sorry\.\.\.<\/title>/u)

/**
 * Whether Google sent its "Sorry..." page in place of an InnerTube answer: it refuses the server's
 * address, for that endpoint alone. Seen 2026-12-23, when search got it (403) while player and browse
 * requests still worked. youtubei.js keeps the body in the error's `info`.
 */
export function isRefusedAddress(error: Error): boolean {
	return error instanceof Utils.InnertubeError && SORRY_PAGE.allows(error.info)
}

/**
 * Whether the reason of a `LOGIN_REQUIRED` refusal without video details says the video is private:
 * "Private video" from the player on 2026-12-24.
 */
export function isPrivateReason(reason?: string): boolean {
	return reason !== undefined && /private/iu.test(reason) && !BOT_CHECK_REASON.test(reason)
}

// ---------------------------------------------------------------------------
// Timeout helpers
// ---------------------------------------------------------------------------

/**
 * Default per-call timeout for InnerTube metadata calls (channel info, video info, playlists).
 * The shared client only issues metadata calls; playback (deciphering, SABR) uses the separate
 * `playbackInnertube()` in `features/player/server/innertube.ts`.
 */
export const YOUTUBE_DEFAULT_TIMEOUT_MS = 10_000

/**
 * Extended timeout for search and related-video calls, which can take longer under load.
 */
export const YOUTUBE_SEARCH_TIMEOUT_MS = 20_000

/** Minimal shape of `fetch`, without Bun's `preconnect` static so a plain wrapper satisfies it. */
type FetchLike = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>

/**
 * Wraps a `fetch` implementation so every request aborts after `timeoutMs`, combined with any
 * signal the caller already passed. Exported for testing with a short timeout and a stubbed fetch.
 * The backstop timeout (max of all call timeouts) ensures individual HTTP requests never hang
 * indefinitely regardless of the high-level withTimeout wrapper.
 */
export function withRequestTimeout(
	fetchImpl: FetchLike,
	timeoutMs = YOUTUBE_SEARCH_TIMEOUT_MS,
): FetchLike {
	// oxlint-disable-next-line typescript/promise-function-async
	return (input, init) => {
		const timeout = AbortSignal.timeout(timeoutMs)
		const signal = AbortSignal.any([timeout, init?.signal].filter((s) => s instanceof AbortSignal))

		return fetchImpl(input, { ...init, signal })
	}
}

/**
 * Races a promise against a timeout. If the promise does not resolve or reject within `ms`,
 * rejects with a TimeoutError. Use this around every high-level youtubei.js call:
 *
 *   const info = await withTimeout((await youtube()).getBasicInfo(id), YOUTUBE_DEFAULT_TIMEOUT_MS)
 *
 * For search and related-video calls use YOUTUBE_SEARCH_TIMEOUT_MS instead.
 */
// oxlint-disable-next-line typescript/promise-function-async
export function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
	return new Promise<T>((resolve, reject) => {
		const signal = AbortSignal.timeout(ms)
		signal.addEventListener(
			'abort',
			() => {
				// oxlint-disable-next-line typescript/no-unsafe-assignment
				const { reason } = signal
				reject(reason instanceof Error ? reason : new Error(`${reason}`))
			},
			{ once: true },
		)
		promise.then(resolve, reject)
	})
}

// ---------------------------------------------------------------------------
// Shared InnerTube client with 6 h rotation and 4xx failure tracking
// ---------------------------------------------------------------------------

/** How long a client instance lives before a replacement is built. */
const CLIENT_MAX_AGE_MS = 6 * 60 * 60 * 1000

/** How many consecutive InnerTube 4xx responses trigger early client recreation. */
const CLIENT_4XX_THRESHOLD = 5

type InnertubeOptions = NonNullable<Parameters<typeof Innertube.create>[0]>

interface ClientState {
	hasClient: boolean
	createdAt: number
	consecutive4xx: number
}

interface ClientEntry {
	promise: Promise<Innertube>
	createdAt: number
	failures: { consecutive4xx: number }
}

/** How long to keep an old client before trying again to replace it, after a failed attempt. */
const CLIENT_REFRESH_RETRY_MS = 30_000

/**
 * A lazily created anonymous InnerTube client (no cookies, no account, fixed locale: requests carry
 * nothing that identifies the user on whose behalf they are made). Once it is 6 h old
 * (CLIENT_MAX_AGE_MS) it keeps answering while its replacement is built. A proxy rotation or
 * CLIENT_4XX_THRESHOLD consecutive InnerTube 4xx responses, which are counted by wrapping its fetch,
 * drop it at once.
 */
// oxlint-disable-next-line typescript/explicit-module-boundary-types
export function createClientHolder(options: InnertubeOptions) {
	let client: ClientEntry | null = null
	let refreshing: ClientEntry | null = null
	let retryAt = 0

	function reset() {
		client = null
		refreshing = null
		retryAt = 0
	}

	onProxyRotation(reset)

	function withFailureTracking(fetchImpl: FetchLike, failures: ClientEntry['failures']): FetchLike {
		return async (input, init) => {
			const response = await fetchImpl(input, init)
			await captureResponse(response)

			if (response.status >= 400 && response.status < 500) {
				failures.consecutive4xx += 1

				if (client?.failures === failures && failures.consecutive4xx >= CLIENT_4XX_THRESHOLD) {
					reset()
				}
			} else {
				failures.consecutive4xx = 0
			}

			return response
		}
	}

	function build(buildOptions = options): ClientEntry {
		const failures = { consecutive4xx: 0 }

		const promise = Innertube.create({
			...buildOptions,
			// FetchFunction is `typeof fetch`, which includes Bun's `preconnect` static; our wrapper
			// only needs the call signature, which is all Innertube ever uses.
			// oxlint-disable-next-line typescript/no-unsafe-type-assertion, anti-slop/require-safety-comment-for-type-assertion
			fetch: withFailureTracking(withRequestTimeout(youtubeFetch), failures) as typeof fetch,
		})

		return { promise, createdAt: Date.now(), failures }
	}

	function refresh() {
		/*
		 * Without `fail_fast`, a refused session request resolves with a session youtubei.js made up,
		 * which would replace a client that still works.
		 */
		const replacement = build({ ...options, fail_fast: true })
		refreshing = replacement
		replacement.promise.then(
			() => {
				/* A hard reset invalidates builds made with the previous address or failed client. */
				if (refreshing === replacement) {
					client = replacement
					refreshing = null
				}
			},
			(error) => {
				if (refreshing === replacement) {
					refreshing = null
					retryAt = Date.now() + CLIENT_REFRESH_RETRY_MS
				}

				invariant.warn('[youtube] client refresh failed:', error)
			},
		)
	}

	// oxlint-disable-next-line typescript/promise-function-async
	function get(): Promise<Innertube> {
		const now = Date.now()

		if (!client) {
			const initial = build()
			client = initial
			initial.promise = initial.promise.catch((error) => {
				if (client === initial) {
					reset()
				}

				throw error
			})
		} else if (now - client.createdAt > CLIENT_MAX_AGE_MS && !refreshing && now >= retryAt) {
			refresh()
		}

		return client.promise
	}

	return {
		get,
		reset,
		state: (): ClientState => ({
			hasClient: client !== null,
			createdAt: client?.createdAt ?? 0,
			consecutive4xx: client?.failures.consecutive4xx ?? 0,
		}),
	}
}

const metadataClient = createClientHolder({
	lang: 'en',
	location: 'US',
	// Pin to UTC so scheduled-stream text arrives in a known timezone.
	timezone: 'UTC',
	retrieve_player: false,
	// Not `generate_session_locally`: since 2026-09-26 /player answers a locally made visitor
	// session with LOGIN_REQUIRED ("Sign in to confirm you're not a bot") for every video.
})

/** Shared anonymous InnerTube client for metadata calls (no player script, so no deciphering). */
// oxlint-disable-next-line typescript/promise-function-async
export function youtube(): Promise<Innertube> {
	return metadataClient.get()
}

/**
 * Test-only: expose internal state so tests can verify client rotation behaviour.
 * @internal
 */
export function youtubeClientState(): ClientState {
	return metadataClient.state()
}

/**
 * Test-only: reset the shared client so a new one is created on the next call.
 * @internal
 */
export function resetYoutubeClient(): void {
	metadataClient.reset()
}

export function isChannelId(id: string | undefined): id is string {
	// oxlint-disable-next-line eslint/require-unicode-regexp, anti-slop/no-runtime-typeof
	return typeof id === 'string' && /^UC[\w-]{22}$/.test(id)
}

export function isPlaylistId(id: string | undefined): id is string {
	// oxlint-disable-next-line eslint/require-unicode-regexp, anti-slop/no-runtime-typeof
	return typeof id === 'string' && /^(?:PL|UU|OL|LL|RD|IV|FL)[\w-]+$/.test(id)
}

export function isVideoId(id: string | undefined): id is string {
	// oxlint-disable-next-line eslint/require-unicode-regexp, anti-slop/no-runtime-typeof
	return typeof id === 'string' && /^[\w-]{11}$/.test(id)
}

// oxlint-disable-next-line typescript/explicit-module-boundary-types
export function isThumbnailFile(filename: string) {
	// oxlint-disable-next-line eslint/prefer-named-capture-group, eslint/require-unicode-regexp
	return /^(default|mqdefault|hqdefault|sddefault|maxresdefault|hq720)\.(jpg|webp)$/.test(filename)
}

const MULTIPLIERS = new Map([
	['K', 1e3],
	['M', 1e6],
	['B', 1e9],
	['THOUSAND', 1e3],
	['MILLION', 1e6],
	['BILLION', 1e9],
])

/**
 * Parses "1.9M views", "6.4M", "2.8 million views", "12,345 views", "No views" into a number.
 */
export function parseViewCount(text: string | undefined): number {
	// oxlint-disable-next-line typescript/strict-boolean-expressions
	if (!text) {
		return 0
	}

	// oxlint-disable-next-line eslint/prefer-named-capture-group, eslint/require-unicode-regexp
	const match = /([\d.]+)\s*(thousand|million|billion|[KMB])?/i.exec(text.replaceAll(',', ''))

	if (!match) {
		return 0
	}

	const [, amount, unit = ''] = match

	return Math.round(Number(amount) * (MULTIPLIERS.get(unit.toUpperCase()) ?? 1))
}

const UNITS_MS = new Map([
	['s', 1e3],
	['second', 1e3],
	['m', 60e3],
	['min', 60e3],
	['minute', 60e3],
	['h', 3600e3],
	['hour', 3600e3],
	['d', 86_400e3],
	['day', 86_400e3],
	['w', 7 * 86_400e3],
	['week', 7 * 86_400e3],
	['mo', 30 * 86_400e3],
	['month', 30 * 86_400e3],
	['y', 365 * 86_400e3],
	['year', 365 * 86_400e3],
])

/**
 * Parses "9 hours ago", "17h ago", "Streamed 2 days ago" into an approximate epoch (ms).
 * Returns null when the text is not a relative date.
 */
export function parseRelativeDate(text: string | undefined, now = Date.now()): number | null {
	// oxlint-disable-next-line typescript/strict-boolean-expressions
	if (!text) {
		return null
	}

	// oxlint-disable-next-line eslint/prefer-named-capture-group, eslint/require-unicode-regexp
	const match = /(\d+)\s*(mo|[smhdwy]|second|min|minute|hour|day|week|month|year)s?\b/i.exec(text)

	if (!match) {
		return null
	}

	const unit = UNITS_MS.get(match[2].toLowerCase())

	return unit === undefined ? null : now - Number(match[1]) * unit
}

export function isDuration(text: string | undefined): boolean {
	// oxlint-disable-next-line eslint/prefer-named-capture-group, eslint/require-unicode-regexp
	return text !== undefined && /^\d+(:\d{2})+$/.test(text.trim())
}

/**
 * Parses "3:38:11" -> 13091, "4:05" -> 245, "0:45" -> 45.
 * Returns null when the text is not a duration string.
 */
export function parseDuration(text: string): number | null {
	if (!isDuration(text)) {
		return null
	}

	const parts = text.trim().split(':').map(Number)

	return parts.reduce((acc, n) => acc * 60 + n, 0)
}

/**
 * Parses YouTube's en-US scheduled stream text such as
 * "Scheduled for 2/19/27, 7:00 PM" or just "2/19/27, 7:00 PM".
 * YouTube formats this text in the session's timezone, which we pin to UTC.
 * 2-digit years are interpreted as 20YY. 12 AM = 00:00, 12 PM = 12:00.
 * Returns epoch ms, or null when the text doesn't match.
 */
export function parseScheduled(text: string): number | null {
	const m =
		// oxlint-disable-next-line eslint/prefer-named-capture-group, eslint/require-unicode-regexp
		/(?:Scheduled for\s+)?(\d{1,2})\/(\d{1,2})\/(\d{2,4}),\s+(\d{1,2}):(\d{2})\s+(AM|PM)/i.exec(
			text,
		)

	if (!m) {
		return null
	}

	const [, mon, day, rawYear, rawH, min, ampm] = m
	const year = rawYear.length === 2 ? 2000 + Number(rawYear) : Number(rawYear)
	let hour = Number(rawH)
	const ap = ampm.toUpperCase()

	if (ap === 'AM' && hour === 12) {
		hour = 0
	} else if (ap === 'PM' && hour !== 12) {
		hour += 12
	}

	return Date.UTC(year, Number(mon) - 1, Number(day), hour, Number(min))
}

export interface LockupVideo {
	id: string
	title: string
	type: VideoType
	membersOnly: boolean
	/** Seconds. Null for live streams, upcoming streams, stations, and shorts. */
	durationSeconds: number | null
	/** Epoch ms start of an upcoming premiere or live stream. Null otherwise. */
	scheduledAt: number | null
	views: number
	/** Approximate, derived from relative text like "3 days ago" */
	uploadedAt: number | null
	channelId: string | null
	channelName: string | null
	/** Handle without "@" */
	channelHandle: string | null
	avatarUrl: string | null
	/**
	 * People watching a stream that is live now, from the lockup's "7.9K watching" (so rounded as
	 * YouTube rounds it); null when the lockup has no such text. Only a live lockup sets it. It is
	 * not `views`: a live lockup names no view count, and `videos.views` holds the total.
	 */
	liveViewers?: number | null
}

/**
 * The view count in a Shorts tile's label, which reads "<title>, 2.8 million views - play Short".
 * The title can hold numbers too, so the last count before "views" is the one.
 */
function shortsLabelViews(label: string): string {
	const counts = [
		...label.matchAll(/[\d.,]+(?:\s*(?:thousand|million|billion|[KMB]))?(?=\s+views?\b)/giu),
	]

	return counts.at(-1)?.[0] ?? ''
}

/**
 * Extracts a video from a LockupView or ShortsLockupView node.
 *
 * - `opts.now` pins the clock for `uploadedAt` so tests are reproducible.
 * - `opts.fromStreamsTab` forces `type: 'vod'` for lockups that come from a
 *   channel's Live/streams tab, where all content with a duration badge is a VOD.
 *
 * Returns null for playlists and mixes. Stations, live streams, upcoming streams
 * and VODs are now returned (callers that need only plain videos must filter by type).
 */
// oxlint-disable-next-line eslint/complexity, eslint/max-statements, eslint/max-lines-per-function
export function parseLockup(
	node: Helpers.YTNode,
	opts?: { now?: number; fromStreamsTab?: boolean },
): LockupVideo | null {
	// oxlint-disable-next-line typescript/no-explicit-any, typescript/no-unsafe-assignment, typescript/no-unsafe-type-assertion, anti-slop/require-safety-comment-for-type-assertion
	const lockup = node as any
	const now = opts?.now ?? Date.now()
	const fromStreamsTab = opts?.fromStreamsTab ?? false

	// ShortsLockupView — Shorts tab; id lives in the reel-watch endpoint payload.
	// oxlint-disable-next-line typescript/no-unsafe-member-access
	if (lockup?.type === 'ShortsLockupView') {
		// oxlint-disable-next-line typescript/no-unsafe-assignment, typescript/no-unsafe-member-access
		const videoId: string = lockup.on_tap_endpoint?.payload?.videoId ?? ''

		if (!isVideoId(videoId)) {
			return null
		}

		// oxlint-disable-next-line typescript/no-unsafe-assignment, typescript/no-unsafe-member-access
		const secondaryText: string = lockup.overlay_metadata?.secondary_text?.text ?? ''
		// oxlint-disable-next-line typescript/no-unsafe-assignment, typescript/no-unsafe-member-access
		const label: string = lockup.accessibility_text ?? ''

		return {
			id: videoId,
			// oxlint-disable-next-line typescript/no-unsafe-assignment, typescript/no-unsafe-member-access
			title: lockup.overlay_metadata?.primary_text?.text ?? '',
			type: 'short',
			membersOnly: false,
			durationSeconds: null,
			scheduledAt: null,
			views: parseViewCount(secondaryText === '' ? shortsLabelViews(label) : secondaryText),
			uploadedAt: null,
			channelId: null,
			channelName: null,
			channelHandle: null,
			avatarUrl: null,
		}
	}

	// oxlint-disable-next-line typescript/no-unsafe-member-access
	if (lockup?.type !== 'LockupView') {
		return null
	}

	// STATION must be checked before VIDEO: a station has a LIVE-style badge but
	// is not a live stream — the player reports it as one (handled in step 3).
	// oxlint-disable-next-line typescript/no-unsafe-member-access
	if (lockup.content_type === 'STATION') {
		// oxlint-disable-next-line typescript/no-unsafe-argument, typescript/no-unsafe-member-access
		if (!isVideoId(lockup.content_id ?? '')) {
			return null
		}

		// oxlint-disable-next-line typescript/no-unsafe-argument
		const { parts, channelId, channelName, handle, avatarUrl } = extractLockupMeta(lockup)
		// oxlint-disable-next-line eslint/require-unicode-regexp
		const ageText = parts.find((t) => /\bago\b/i.test(t))
		// oxlint-disable-next-line eslint/require-unicode-regexp
		const viewsText = parts.find((t) => /views?$/i.test(t) || /^[\d.,]+\s*[KMB]?$/i.test(t))

		return {
			// oxlint-disable-next-line typescript/no-unsafe-assignment, typescript/no-unsafe-member-access
			id: lockup.content_id,
			// oxlint-disable-next-line typescript/no-unsafe-assignment, typescript/no-unsafe-member-access
			title: lockup.metadata?.title?.text ?? '',
			type: 'station',
			membersOnly: false,
			durationSeconds: null,
			scheduledAt: null,
			views: parseViewCount(viewsText),
			uploadedAt: parseRelativeDate(ageText, now),
			channelId,
			channelName,
			// oxlint-disable-next-line typescript/strict-boolean-expressions
			channelHandle: channelId && handle ? decodeURIComponent(handle) : null,
			avatarUrl,
		}
	}

	// PLAYLIST (includes mixes with RD… ids) → null, as before.
	// oxlint-disable-next-line typescript/no-unsafe-member-access
	if (lockup.content_type === 'PLAYLIST') {
		return null
	}

	// oxlint-disable-next-line typescript/no-unsafe-member-access
	if (lockup.content_type !== 'VIDEO') {
		return null
	}

	// oxlint-disable-next-line typescript/no-unsafe-argument, typescript/no-unsafe-member-access
	if (!isVideoId(lockup.content_id ?? '')) {
		return null
	}

	// Inspect thumbnail overlay badges for LIVE style and duration text.
	// oxlint-disable-next-line typescript/no-unsafe-argument, typescript/no-unsafe-member-access
	const overlayBadges = thumbnailBadges(lockup.content_image)

	const liveBadge = overlayBadges.find(
		(b) => b.badge_style === 'THUMBNAIL_OVERLAY_BADGE_STYLE_LIVE',
	)

	const durationBadge = overlayBadges.find((b) => isDuration(b.text))

	// oxlint-disable-next-line typescript/no-unsafe-argument
	const { parts, channelId, channelName, handle, avatarUrl } = extractLockupMeta(lockup)
	// oxlint-disable-next-line eslint/require-unicode-regexp
	const ageText = parts.find((t) => /\bago\b/i.test(t))
	// oxlint-disable-next-line eslint/require-unicode-regexp
	const viewsText = parts.find((t) => /views?$/i.test(t) || /^[\d.,]+\s*[KMB]?$/i.test(t))

	// `membersOnly`: a BadgeView in a metadata row with style BADGE_MEMBERS_ONLY.
	// oxlint-disable-next-line typescript/no-unsafe-argument
	const membersOnly = metadataRows(lockup).some((row) =>
		row.badges.some((badge) => badge.style === 'BADGE_MEMBERS_ONLY'),
	)

	const base = {
		// oxlint-disable-next-line typescript/no-unsafe-member-access, typescript/no-unsafe-type-assertion, anti-slop/require-safety-comment-for-type-assertion
		id: lockup.content_id as string,
		// oxlint-disable-next-line typescript/no-unsafe-member-access, typescript/no-unsafe-type-assertion, anti-slop/require-safety-comment-for-type-assertion
		title: (lockup.metadata?.title?.text ?? '') as string,
		membersOnly,
		views: parseViewCount(viewsText),
		uploadedAt: parseRelativeDate(ageText, now),
		channelId,
		channelName,
		// oxlint-disable-next-line typescript/strict-boolean-expressions
		channelHandle: channelId && handle ? decodeURIComponent(handle) : null,
		avatarUrl,
	}

	if (liveBadge) {
		// oxlint-disable-next-line eslint/require-unicode-regexp
		const watchingText = parts.find((t) => /\bwatching$/i.test(t))

		return {
			...base,
			type: 'livestream',
			durationSeconds: null,
			scheduledAt: null,
			liveViewers: watchingText === undefined ? null : parseViewCount(watchingText),
		}
	}

	if (durationBadge) {
		const durationSeconds = parseDuration(durationBadge.text)
		// A lockup from the channel streams tab is always a VOD; otherwise check for
		// "Streamed X ago" text in the metadata row (fragile — absent right after a stream ends).
		const isVod = fromStreamsTab || parts.some((p) => p.startsWith('Streamed '))

		return { ...base, type: isVod ? 'vod' : 'video', durationSeconds, scheduledAt: null }
	}

	// No duration and no LIVE badge → upcoming stream (or possibly a premiere, unverified).
	const schedText = parts.find(
		// oxlint-disable-next-line eslint/require-unicode-regexp
		(p) => p.startsWith('Scheduled for ') || /^\d+\/\d+\/\d+,\s+\d/.test(p),
	)

	// oxlint-disable-next-line typescript/strict-boolean-expressions
	const scheduledAt = schedText ? parseScheduled(schedText) : null

	return { ...base, type: 'livestream', durationSeconds: null, scheduledAt }
}

// ---------------------------------------------------------------------------
// Internal helpers
// ---------------------------------------------------------------------------

/** A lockup's flattened metadata parts and channel identity fields. */
interface LockupMeta {
	parts: string[]
	channelId: string | null
	channelName: string | null
	handle: string | undefined
	avatarUrl: string | null
}

/** The badges over a lockup's thumbnail, such as LIVE or its duration. */
function thumbnailBadges(image: YTNodes.LockupView['content_image']): YTNodes.ThumbnailBadgeView[] {
	if (!(image instanceof YTNodes.ThumbnailView)) {
		return []
	}

	return image.overlays.flatMap((overlay) => ('badges' in overlay ? overlay.badges : []))
}

/** The rows of text under a lockup's title. */
function metadataRows(
	lockup: Pick<YTNodes.LockupView, 'metadata'>,
): YTNodes.ContentMetadataView['metadata_rows'] {
	return lockup.metadata?.metadata?.metadata_rows ?? []
}

/**
 * The name of the channel a lockup's avatar links to. YouTube leaves the name row out where the
 * page names the channel already: a course, some playlists and a channel's home page list a video
 * as "91K", "2y ago" (seen 2026-12-31). The avatar's label names it on every one of them; without
 * a label the first row is the name only when the views and the age have a row of their own.
 */
function lockupChannelName(rows: string[][], avatarLabel: string | undefined): string | null {
	const labelled = /^Go to channel (?<name>.+)$/su.exec(avatarLabel ?? '')?.groups?.name

	if (labelled !== undefined) {
		return labelled
	}

	return rows.slice(1).some((row) => row.length > 0) ? (rows[0]?.[0] ?? null) : null
}

/**
 * Extracts the flat parts list, and channel identity fields
 * from a LockupView node (used by parseLockup for both VIDEO and STATION).
 */
function extractLockupMeta(lockup: Pick<YTNodes.LockupView, 'metadata'>): LockupMeta {
	const rows = metadataRows(lockup).map((row) =>
		(row.metadata_parts ?? []).map((part) => part.text?.text ?? ''),
	)

	const parts = rows.flat()

	// oxlint-disable-next-line typescript/no-explicit-any, typescript/no-unsafe-assignment, typescript/no-unsafe-type-assertion, anti-slop/require-safety-comment-for-type-assertion
	const image = lockup.metadata?.image as any
	// oxlint-disable-next-line typescript/no-unsafe-assignment, typescript/no-unsafe-member-access
	const channelLink = image?.renderer_context?.command_context?.on_tap?.payload
	// oxlint-disable-next-line typescript/no-unsafe-assignment, typescript/no-unsafe-member-access
	const browseId: string | undefined = channelLink?.browseId
	// oxlint-disable-next-line eslint/prefer-named-capture-group, eslint/require-unicode-regexp, typescript/no-unsafe-assignment, typescript/no-unsafe-call, typescript/no-unsafe-member-access
	const handle: string | undefined = channelLink?.canonicalBaseUrl?.match(/^\/@([^/?#]+)/)?.[1]
	// oxlint-disable-next-line typescript/strict-boolean-expressions
	const channelId = browseId && isChannelId(browseId) ? browseId : null
	// oxlint-disable-next-line typescript/no-unsafe-assignment, typescript/no-unsafe-member-access
	const avatarUrl: string | null = image?.avatar?.image?.[0]?.url ?? null

	// oxlint-disable-next-line typescript/no-unsafe-assignment, typescript/no-unsafe-member-access
	const avatarLabel: string | undefined = image?.a11y_label
	const channelName = channelId === null ? null : lockupChannelName(rows, avatarLabel)

	return { parts, channelId, channelName, handle, avatarUrl }
}
