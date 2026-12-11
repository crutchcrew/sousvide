import { HttpError } from './http'

/*
 * The native API has no version yet. `X-API-Version` is reserved for it (decision A10): when a
 * breaking change is needed, add the header here, in the one place every native route shares.
 */
export function badRequest(message: string): HttpError {
	return new HttpError(400, 'BAD_REQUEST', message)
}

/*
 * `requireId` is what the routes written before the API redesign use. A new or rewritten route takes `videoIdParam`, `channelIdParam` or
 * `playlistIdParam` and declares `noStore` on `route` instead (`server/http.ts`); it goes when
 * its last caller has moved.
 */
export function requireId<Id extends string>(
	id: string | undefined,
	guard: (id: string | undefined) => id is Id,
	label: string,
): Id {
	if (!guard(id)) {
		throw badRequest(`Invalid ${label}`)
	}

	return id
}

const RATE_LIMIT_RETRY_AFTER_SECONDS = 60

/** 503 for the native routes while YouTube limits requests or blocks us, so one code covers both. */
export function youtubeRateLimited(): Response {
	return Response.json(
		{ error: { code: 'RATE_LIMITED', message: 'YouTube is limiting requests' } },
		{ status: 503, headers: { 'Retry-After': String(RATE_LIMIT_RETRY_AFTER_SECONDS) } },
	)
}
