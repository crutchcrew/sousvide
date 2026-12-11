import { type } from 'arktype'
import type { APIRoute } from 'astro'

import { pairingBody } from '../../../../server/auth/pairing-access'
import { pairings } from '../../../../server/auth/pairings'
import { HttpError, noContent, parseJson, route } from '../../../../server/http'

/*
 * One try at a code per request, spent before the code is read, so a wrong guess costs the same as a
 * right one. The buckets are the ones the `/pair` page spends (`checkPairingCodeAttempt`).
 */
const options = {
	limit: { bucket: 'pairingCode', subject: 'both', key: 'pairing-code' },
	noStore: true,
} as const

const decisionBody = type({ status: "'approved' | 'denied'" }).onUndeclaredKey('delete')

function notFound(): HttpError {
	return new HttpError(404, 'NOT_FOUND', 'No pairing with this code. It may have expired')
}

/**
 * `GET /api/auth/pairings/<userCode>`: the TV behind a scanned or typed code, for the confirmation.
 * Reading it marks it `opened`, which the TV shows as "Confirm on your phone".
 */
export const GET: APIRoute = route.authorized(
	'user',
	({ params }) => {
		const pairing = pairings.open(params.code ?? '')

		if (pairing === null) {
			throw notFound()
		}

		return Response.json(pairingBody(pairing))
	},
	options,
)

/**
 * `PATCH /api/auth/pairings/<userCode>` with `{ status: "approved" | "denied" }`: the caller's
 * decision. Approved, the TV's next poll gets a session for the caller; denied ("Not me"), it is told
 * so. 204, also when the caller repeats their own decision; 404 for an unknown or expired code; 409
 * when someone already decided it.
 */
export const PATCH: APIRoute = route.authorized(
	'user',
	async ({ params, user, request }) => {
		const { status } = await parseJson(request, decisionBody, { maxBytes: 1024 })
		const decision = status === 'approved' ? 'approve' : 'deny'

		switch (pairings.decide(params.code ?? '', user.id, decision)) {
			case 'decided': {
				return noContent()
			}

			case 'not-found': {
				throw notFound()
			}

			case 'already-decided': {
				throw new HttpError(409, 'PAIRING_DECIDED', 'This code was already approved or declined')
			}

			default: {
				throw new Error('Unhandled pairing decision')
			}
		}
	},
	options,
)
