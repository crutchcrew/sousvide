import { type } from 'arktype'

import { checkLimits, LIMITS, type Rule } from './limits'

/*
 * The limit spends the engine asks of this process, by `POST /api/engine/limits` (`engine-limits.ts`)
 * or on its socket (`engine-socket.ts`). Kept apart from both so the socket, which `start.ts` serves
 * from source, loads nothing but the limiter.
 */

/** `{ checks: [key, limit name, group][] }`. */
export const limitsBody = type({ checks: type(['string', 'string', 'string']).array() })

export type NamedChecks = (typeof limitsBody.infer)['checks']

function isLimitName(name: string): name is keyof typeof LIMITS {
	return Object.hasOwn(LIMITS, name)
}

/**
 * Spends `checks` as `checkLimits` spends a route's declared limit: the `Retry-After` seconds, null
 * when the request may go ahead, or `undefined`, spending nothing, when one names no limit.
 */
export function spendNamedChecks(checks: NamedChecks): number | null | undefined {
	const rules: [string, Rule, string][] = []

	for (const [key, name, group] of checks) {
		if (!isLimitName(name)) {
			return undefined
		}

		rules.push([key, LIMITS[name], group])
	}

	return checkLimits(...rules)
}
