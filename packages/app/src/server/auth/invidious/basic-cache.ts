import type { User } from '../../user'
import { attemptSignIn } from '../attempt'
import { loadUser } from '../session'
import { credentialCacheKey } from '../token-service'
import { parseBasic } from './headers'

interface Options {
	key?: (header: string) => string
	attempt?: typeof attemptSignIn
	userLoader?: typeof loadUser
	now?: () => number
}

interface BasicAuth {
	resolve: (request: Request, clientAddress: string) => Promise<User | null>
	deleteUser: (userId: string) => void
}

export function createBasicAuth({
	key = credentialCacheKey,
	attempt = attemptSignIn,
	userLoader = loadUser,
	now = () => Date.now(),
}: Options = {}): BasicAuth {
	const entries = new Map<string, { userId: string | null; until: number }>()
	const pending = new Map<string, ReturnType<typeof resolveUncached>>()
	let generation = 0

	async function resolveUncached(
		input: {
			request: Request
			clientAddress: string
			credentials: { username: string; password: string }
		},
		hash: string,
	) {
		const { request, clientAddress, credentials } = input

		const started = generation
		const result = await attempt({ ...credentials, request, clientAddress })

		if (started !== generation) {
			return null
		}

		const userId = result.status === 'ok' ? result.user.id : null

		// A busy or limited attempt says nothing about the credentials, so it isn't cached.
		if (result.status !== 'limited' && result.status !== 'busy') {
			entries.set(hash, { userId, until: now() + (userId === null ? 60_000 : 5 * 60_000) })

			if (entries.size > 1000) {
				const oldest = entries.keys().next()

				if (oldest.done !== true) {
					entries.delete(oldest.value)
				}
			}
		}

		return userId === null ? null : userLoader(userId)
	}

	return {
		async resolve(request: Request, clientAddress: string) {
			const header = request.headers.get('Authorization')
			const credentials = parseBasic(header)

			if (credentials === null || header === null) {
				return null
			}

			const hash = key(header)
			const cached = entries.get(hash)

			if (cached && cached.until > now()) {
				entries.delete(hash)
				entries.set(hash, cached)

				return cached.userId === null ? null : userLoader(cached.userId)
			}

			const inflight = pending.get(hash)

			if (inflight) {
				return inflight
			}

			const promise = resolveUncached({ request, clientAddress, credentials }, hash)
			pending.set(hash, promise)

			try {
				return await promise
			} finally {
				pending.delete(hash)
			}
		},
		deleteUser(userId: string): void {
			generation += 1

			for (const [hash, entry] of entries) {
				if (entry.userId === userId) {
					entries.delete(hash)
				}
			}
		},
	}
}

export const basicAuth = createBasicAuth()
