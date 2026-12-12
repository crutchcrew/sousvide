/*
 * Mints the credentials a contract run uses, with the app's own modules, into the database both
 * stacks will copy: run as a child process with the database path and SOUSVIDE_AUTH_SECRETS of the
 * run, so both stacks verify them like their own.
 *
 * `bun bench/contract/lib/mint.ts <out.json>`
 */
import { argv, write } from 'bun'
import { exit } from 'node:process'

import { createApiTokens } from '../../../packages/app/src/server/auth/invidious/api-tokens'
import { tokenService } from '../../../packages/app/src/server/auth/token-service'
import { ADMIN_ID, ALICE_ID, BOB_ID, type Credentials } from './users'

async function access(userId: string): Promise<{ token: string; sessionId: string }> {
	const { sessionId } = tokenService.createSession(userId, 'sousvide-contract', { client: 'web' })
	const token = await tokenService.signAccess({ sub: userId, sid: sessionId })

	return { token, sessionId }
}

if (import.meta.main) {
	const [out = ''] = argv.slice(2)
	const revoked = await access(ALICE_ID)

	tokenService.revokeSession(revoked.sessionId)

	const alice = await access(ALICE_ID)
	const bob = await access(BOB_ID)
	const admin = await access(ADMIN_ID)

	const credentials: Credentials = {
		alice: alice.token,
		bob: bob.token,
		admin: admin.token,
		revoked: revoked.token,
		invidious: createApiTokens().issue(ALICE_ID, [':*'], { label: 'contract' }).token,
	}

	await write(out, JSON.stringify(credentials))

	// The app's modules keep timers and a database handle open.
	exit(0)
}
