import { invariant } from '@crutchcrew/invariant'
import type { APIRoute } from 'astro'

import { searchSuggestions } from '#/features/search/server/discovery'
import { HttpError, route } from '#/server/http'
import { checkLimits, LIMITS, subjectGroup, subjectKey, tooManyRequests } from '#/server/limits'
import { badRequest } from '#/server/native-api'

const MAX_QUERY_LENGTH = 200

/**
 * `GET /api/search/suggestions?q=`: the autocomplete suggestions for a partial search, `{ query,
 * suggestions }`. `q` is required and trimmed, at most 200 characters (else 400); an empty one
 * answers an empty list without asking YouTube. Rate limited like the search page, in a bucket of
 * its own, since a client asks on every keystroke; YouTube failing answers 502 `UPSTREAM`.
 */
export const GET: APIRoute = route.public(async ({ request, locals, clientAddress }) => {
	const raw = new URL(request.url).searchParams.get('q')

	if (raw === null) {
		throw badRequest('Missing search query')
	}

	const query = raw.trim()

	if (query.length > MAX_QUERY_LENGTH) {
		throw badRequest(`The search query is over ${MAX_QUERY_LENGTH} characters`)
	}

	if (query === '') {
		return Response.json({ query, suggestions: [] })
	}

	const subject = subjectKey(locals.user, request, clientAddress)
	const group = subjectGroup(locals.user, request, clientAddress)
	const retryAfter = checkLimits([`${subject}:search-suggestions`, LIMITS.search, group])

	if (retryAfter !== null) {
		return tooManyRequests(retryAfter)
	}

	try {
		return Response.json({ query, suggestions: await searchSuggestions(query) })
	} catch (error) {
		invariant.error('[search suggestions]', error)

		throw new HttpError(502, 'UPSTREAM', 'YouTube did not answer the search suggestions')
	}
})
