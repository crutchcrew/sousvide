/* Checks a response body against one of the app's arktype contracts (`server/invidious/contracts/`). */
import { assertContract } from '../../../packages/app/src/server/invidious/contracts/assert'

/** The first problem with a JSON body (its text), or null when it satisfies the contract. */
export type Contract = (body: string) => string | null

/** `Step.contract` for an app schema, e.g. `contract(authFeedResponse)`. */
export function contract(schema: Parameters<typeof assertContract>[0]): Contract {
	return (body) => {
		try {
			assertContract(schema, JSON.parse(body))

			return null
		} catch (error) {
			return error instanceof Error ? error.message : String(error)
		}
	}
}
