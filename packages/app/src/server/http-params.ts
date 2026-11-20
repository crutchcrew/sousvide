import { isListId } from '../lib/queue'
import { isVideoId } from '../lib/video-query'
import { HttpError } from './http-error'
import { isChannelId } from './youtube'

/*
 * A query parameter a route does not read is ignored. Invidious clients still send `hl`, `region`,
 * `thin_mode` and the `fields` and `pretty` that upstream removed on 2023-11-20; none changes a
 * response.
 */
export function queryString(url: URL, name: string): string | null {
	return url.searchParams.get(name)
}

/** An integer query parameter within `min` and `max`, or `default` when absent; anything else is 400. */
export function queryInt(
	url: URL,
	name: string,
	options: { min: number; max: number; default: number },
): number {
	const raw = queryString(url, name)

	if (raw === null) {
		return options.default
	}

	const value = Number(raw)

	if (
		!/^-?\d+$/u.test(raw) ||
		!Number.isSafeInteger(value) ||
		value < options.min ||
		value > options.max
	) {
		throw new HttpError(400, 'BAD_REQUEST', `Invalid ${name}`)
	}

	return value
}

/** One of `values` from a query parameter, or `fallback` when absent; anything else is 400. */
// oxlint-disable-next-line eslint/max-params -- The query helper follows the agreed (url, name, values, default) API.
export function queryEnum<Value extends string>(
	url: URL,
	name: string,
	values: readonly Value[],
	fallback: Value,
): Value {
	const raw = queryString(url, name)

	if (raw === null) {
		return fallback
	}

	const value = values.find((candidate) => candidate === raw)

	if (value === undefined) {
		throw new HttpError(400, 'BAD_REQUEST', `Invalid ${name}`)
	}

	return value
}

/*
 * The path-parameter parsers: one per id kind, each with its own error code, so every route
 * rejects a malformed id the same way. They check the shape only; whether the id names anything
 * is for the loader or command to say (404).
 */

/** A `:videoId` path parameter; 400 `INVALID_VIDEO_ID` for anything that is not a YouTube video id. */
export function videoIdParam(value: string | undefined): string {
	if (value === undefined || !isVideoId(value)) {
		throw new HttpError(400, 'INVALID_VIDEO_ID', 'Invalid video id')
	}

	return value
}

/** A `:channelId` path parameter; 400 `INVALID_CHANNEL_ID` for anything that is not a `UC…` id. */
export function channelIdParam(value: string | undefined): string {
	if (!isChannelId(value)) {
		throw new HttpError(400, 'INVALID_CHANNEL_ID', 'Invalid channel id')
	}

	return value
}

/**
 * A `:playlistId` path parameter; 400 `INVALID_PLAYLIST_ID` for anything that is not shaped like
 * a playlist id. The shape is the one `?list=` takes: it covers the `WL`, `LL` and `HL` aliases,
 * library playlist ids and YouTube's, so the command resolves which of them it is.
 */
export function playlistIdParam(value: string | undefined): string {
	if (value === undefined || !isListId(value)) {
		throw new HttpError(400, 'INVALID_PLAYLIST_ID', 'Invalid playlist id')
	}

	return value
}
