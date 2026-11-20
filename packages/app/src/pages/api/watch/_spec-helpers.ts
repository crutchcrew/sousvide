import { spyOn } from 'bun:test'

import type { APIRoute } from 'astro'

import type { WatchDocument } from '#/features/player/api'
import { TICKET_HEADER } from '#/lib/ticket'
import * as policy from '#/server/policy'
import type { User } from '#/server/user'
import { apiContextStub } from '#tests/setup/astro'

/* What the specs of `/api/watch/<id>` share: a request from a fresh client, and the instance's access mode. */
const ORIGIN = 'https://video.example'

let sequence = 0

/** A fresh video per test (the progressive format is cached by video) and a fresh address (so is the player bucket). */
// oxlint-disable-next-line typescript/explicit-module-boundary-types -- Inferred: the two fields below.
export function freshCall() {
	sequence += 1

	return {
		videoId: `watchapi${sequence.toString(36).padStart(2, '0')}A`,
		address: `10.9.${Math.floor(sequence / 250)}.${sequence % 250}`,
	}
}

export interface Call {
	videoId: string
	address: string
	query?: string
	user?: User | null
	ticket?: string | null
	method?: string
	body?: string
}

/** What a route answered: its body, or the error envelope of a request that failed. */
export type Answer<Body> = Partial<Body> & { error?: { code: string; message: string } }

export async function send<Body = WatchDocument>(
	handler: APIRoute,
	call: Call,
): Promise<{ response: Response; body: Answer<Body> }> {
	const headers = new Headers({ origin: ORIGIN })

	if (call.ticket !== undefined && call.ticket !== null) {
		headers.set(TICKET_HEADER, call.ticket)
	}

	if (call.body !== undefined) {
		headers.set('content-type', 'application/json')
	}

	const request = new Request(`${ORIGIN}/api/watch/${call.videoId}${call.query ?? ''}`, {
		method: call.method ?? 'GET',
		headers,
		body: call.body,
	})

	const response = await handler(
		apiContextStub(request, {
			params: { id: call.videoId },
			locals: { user: call.user ?? null },
			clientAddress: call.address,
		}),
	)

	// SAFETY: every answer of the route is one of the two JSON shapes, and the tests assert which.
	// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- See above.
	const body = (await response.json()) as Answer<Body>

	return { response, body }
}

export function mode(kind: 'public' | 'private'): void {
	spyOn(policy, 'isPublicMode').mockReturnValue(kind === 'public')
}
