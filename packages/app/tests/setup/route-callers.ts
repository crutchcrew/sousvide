import type { APIContext } from 'astro'

import { LIMITS, type Rule } from '#/server/limits'
import type { RouteLimit } from '#/server/route-options'
import type { User } from '#/server/user'

import { apiContextStub } from './astro'

/*
 * Helpers for specs that call a wrapped route as several callers until a declared limit refuses
 * them. `register` is the smallest bucket (3, refilled over an hour), so four requests empty it.
 */
export const LIMITED_RULE: Rule = LIMITS.register

export const BURST = LIMITED_RULE.capacity

/* Two documentation addresses (RFC 5737), so two callers never share an IP bucket by accident. */
export const HOME = '203.0.113.10'

export const OFFICE = '198.51.100.20'

let sequence = 0

/* The limiter is process-wide, so each call names a bucket no other spec has touched. */
export function ownLimit(subject: RouteLimit['subject'] = 'user'): RouteLimit & { key: string } {
	sequence += 1

	return { bucket: 'register', subject, key: `spec-${sequence}` }
}

export function contextOf(user: User | null, clientAddress = HOME): APIContext {
	return apiContextStub(new Request('http://localhost/api/thing'), {
		locals: { user },
		clientAddress,
	})
}

/** The statuses of `times` requests in a row, each with a context of its own as in the runtime. */
export async function statuses(
	run: (ctx: APIContext) => Promise<Response>,
	caller: { user: User | null; address?: string },
	times = BURST + 1,
): Promise<number[]> {
	const answered = await Promise.all(
		Array.from({ length: times }, async () => {
			const response = await run(contextOf(caller.user, caller.address))

			return response.status
		}),
	)

	return answered
}
