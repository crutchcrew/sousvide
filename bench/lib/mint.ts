/*
 * Mints credentials with the app's own modules, run as a child process with the stack's environment
 * (database path and SOUSVIDE_AUTH_SECRETS), so the server verifies them like its own:
 * - a session and access-token cookie for each seeded user `first`…`first + count - 1` (user 0 signs
 *   in for real);
 * - a signed Invidious `/videoplayback` URL for each of those users, for the mock's googlevideo host.
 *
 * `bun bench/lib/mint.ts <first> <count> <origin> <media-bytes> <out.json>`; the access tokens live ten
 * minutes, so the runner mints again for every case.
 */
import { argv, write } from 'bun'
import { exit } from 'node:process'

import { tokenService } from '../../packages/app/src/server/auth/token-service'
import { videoplaybackUrl } from '../../packages/app/src/server/invidious/media-urls'
import { MEDIA_HOST, mediaQuery, SEEDED_VIDEO_ID, seededUserId } from './env'

export interface Minted {
	/** `Cookie` header values, one per user. */
	cookies: string[]
	/** Signed `/videoplayback` paths and queries, one per user. */
	videoplayback: string[]
}

async function mintOne(
	userId: string,
	origin: string,
	query: URLSearchParams,
): Promise<{ cookie: string; videoplayback: string }> {
	const { sessionId } = tokenService.createSession(userId, 'sousvide-bench', { client: 'web' })
	const access = await tokenService.signAccess({ sub: userId, sid: sessionId })

	const url = new URL(
		videoplaybackUrl(origin, {
			upstreamUrl: `https://${MEDIA_HOST}/videoplayback?${query.toString()}`,
			videoId: SEEDED_VIDEO_ID,
			userId,
		}),
	)

	return { cookie: `at=${access}`, videoplayback: `${url.pathname}${url.search}` }
}

if (import.meta.main) {
	const [firstArg = '1', countArg = '0', origin = '', bytesArg = '0', out = ''] = argv.slice(2)
	const query = mediaQuery(Number(bytesArg))

	const users = Array.from({ length: Number(countArg) }, (_, offset) =>
		seededUserId(Number(firstArg) + offset),
	)

	const minted = await Promise.all(users.map(async (userId) => mintOne(userId, origin, query)))

	await write(
		out,
		JSON.stringify({
			cookies: minted.map(({ cookie }) => cookie),
			videoplayback: minted.map(({ videoplayback }) => videoplayback),
		} satisfies Minted),
	)

	// The app's modules keep timers and a database handle open.
	exit(0)
}
