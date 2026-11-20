import { password } from 'bun'

import { config } from '#/server/config'

/** Thrown when too many password operations are already waiting; callers answer 503 and ask to retry. */
export class PasswordBusyError extends Error {
	public constructor() {
		super('Too many password operations are waiting')
		this.name = 'PasswordBusyError'
	}
}

const DEFAULT_MAX_WAITING = 32

/** Seconds a client should wait after a `PasswordBusyError`; a hash takes well under that. */
export const PASSWORD_BUSY_RETRY_AFTER = 2

export interface PasswordWork {
	run: <T>(task: () => Promise<T>) => Promise<T>
}

/**
 * Bounds concurrent password hashing and verification. Each argon2id run holds 64 MiB, so an
 * unbounded burst of sign-ins across different usernames can push a small host into the OOM
 * killer. Extra work waits in FIFO order; past `maxWaiting` waiters, `run` rejects at once so the
 * queue (and the memory behind it) stays bounded.
 */
export function createPasswordWork({
	concurrency,
	maxWaiting = DEFAULT_MAX_WAITING,
}: {
	concurrency: number
	maxWaiting?: number
}): PasswordWork {
	let active = 0
	const waiting: (() => void)[] = []

	function release(): void {
		const next = waiting.shift()

		// The slot passes straight to the next waiter, so `active` stays at the limit.
		if (next === undefined) {
			active -= 1
		} else {
			next()
		}
	}

	return {
		async run<T>(task: () => Promise<T>): Promise<T> {
			if (active < concurrency) {
				active += 1
			} else if (waiting.length >= maxWaiting) {
				throw new PasswordBusyError()
			} else {
				await new Promise<void>((resolve) => {
					waiting.push(resolve)
				})
			}

			try {
				return await task()
			} finally {
				release()
			}
		},
	}
}

export const passwordWork = createPasswordWork({ concurrency: config.passwordConcurrency })

/* The two argon2id calls go through the queue here, so no caller can reach `password` unbounded. */
export async function hashPassword(plain: string): Promise<string> {
	const hash = await passwordWork.run(async () => {
		const result = await password.hash(plain)

		return result
	})

	return hash
}

export async function verifyPassword(plain: string, hash: string): Promise<boolean> {
	const valid = await passwordWork.run(async () => {
		const result = await password.verify(plain, hash)

		return result
	})

	return valid
}
