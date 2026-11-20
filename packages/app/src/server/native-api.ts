import { HttpError, json } from './http'

/*
 * The native API has no version yet. `X-API-Version` is reserved for it (decision A10): when a
 * breaking change is needed, add the header here, in the one place every native route shares.
 */
export function badRequest(message: string): HttpError {
	return new HttpError(400, 'BAD_REQUEST', message)
}

/*
 * `requireId` and `noStoreJson` are what the routes written before the API redesign use. A new or rewritten route takes `videoIdParam`, `channelIdParam` or
 * `playlistIdParam` and declares `noStore` on `route` instead (`server/http.ts`); both go when
 * their last caller has moved.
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

/** A JSON response for personal data: shared caches must not keep it. */
// oxlint-disable-next-line anti-slop/no-unknown-parameters -- Any serialisable body, like json() in server/http.ts.
export function noStoreJson(body: unknown): Response {
	const response = json(body)
	response.headers.set('Cache-Control', 'no-store')

	return response
}

const RATE_LIMIT_RETRY_AFTER_SECONDS = 60

/** 503 for the native routes while YouTube limits requests or blocks us, so one code covers both. */
export function youtubeRateLimited(): Response {
	return Response.json(
		{ error: { code: 'RATE_LIMITED', message: 'YouTube is limiting requests' } },
		{ status: 503, headers: { 'Retry-After': String(RATE_LIMIT_RETRY_AFTER_SECONDS) } },
	)
}
