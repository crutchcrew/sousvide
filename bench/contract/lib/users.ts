/* Who the contract runs act as. Kept apart from mint.ts, which loads the app's modules. */
import { seededUserId } from '../../lib/env'

/** The credentials a step can send (`Step.as`). */
export interface Credentials {
	/** Seeded user 0 (`perf000000000000`): an access token, for a cookie or a bearer header. */
	alice: string
	/** Seeded user 1. */
	bob: string
	/** Seeded user 2, made an admin before the stacks start. */
	admin: string
	/** Alice's token for a session that was revoked: signed and unexpired, but refused. */
	revoked: string
	/** An Invidious API token (`svt_…`) of Alice's with every scope. */
	invidious: string
}

export const ALICE_ID = seededUserId(0)

export const BOB_ID = seededUserId(1)

export const ADMIN_ID = seededUserId(2)
