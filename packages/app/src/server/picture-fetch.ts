import { acrossRotation, youtubeProxyFor } from './youtube-proxy'

interface PictureFetchOptions {
	/** The bound for one picture, retries and body included. */
	timeoutMs?: number
	/** How long a picture may go unanswered before each further request for it. */
	retryAfterMs?: readonly number[]
	/** How many further requests may be unanswered at once, over all pictures. */
	maxRetries?: number
}

interface Answer {
	response: Response
	attempt: AbortController
}

/**
 * Bun keeps connections open, tunnels through the YouTube proxy included, and picks one for the next
 * request. One that a router or the proxy has silently dropped accepts the request and never answers
 * it. So a picture that stays unanswered is asked for again, on a connection of its own, while the
 * first request may still answer: a slow upstream works as before, and the first answer wins.
 *
 * Any answer ends it, a refusal too, and so does an error: YouTube is asked again only after silence.
 * When it is silent for every picture, `maxRetries` keeps the extra requests to a handful.
 */
export function createPictureFetch({
	timeoutMs = 10_000,
	// Pictures take about 50 ms, and up to 2 s in a burst that has to open its connections first.
	retryAfterMs = [2000, 5000],
	maxRetries = 16,
}: PictureFetchOptions = {}): (
	input: string | URL | Request,
	init?: RequestInit,
) => Promise<Response> {
	let retries = 0

	async function firstAnswer(
		input: string | URL | Request,
		init: RequestInit,
		timeout: AbortSignal,
	): Promise<Response> {
		const { promise, resolve, reject } = Promise.withResolvers<Answer>()
		const attempts: AbortController[] = []
		const proxy = youtubeProxyFor(input)
		let failures = 0

		async function send(options: RequestInit): Promise<void> {
			const attempt = new AbortController()
			attempts.push(attempt)

			try {
				const response = await fetch(input instanceof Request ? input.clone() : input, {
					...init,
					...options,
					proxy,
					signal: AbortSignal.any([timeout, attempt.signal]),
				})

				resolve({ response, attempt })
			} catch (error) {
				failures += 1

				// Another request may still answer.
				if (failures === attempts.length) {
					reject(error)
				}
			}
		}

		async function retry(): Promise<void> {
			if (retries >= maxRetries) {
				return
			}

			retries += 1
			// The pool may hold more connections that are as dead as the first.
			await send({ keepalive: false })
			retries -= 1
		}

		const timers = retryAfterMs.map((delay) =>
			setTimeout(() => {
				// oxlint-disable-next-line eslint/no-void -- `send` settles `promise`, so nothing rejects here.
				void retry()
			}, delay),
		)

		// oxlint-disable-next-line eslint/no-void -- As above.
		void send({})

		try {
			const { response, attempt: answered } = await promise

			for (const attempt of attempts) {
				if (attempt !== answered) {
					attempt.abort()
				}
			}

			return response
		} finally {
			for (const timer of timers) {
				clearTimeout(timer)
			}
		}
	}

	return async (input, init = {}) => {
		const timeout = AbortSignal.timeout(timeoutMs)

		return acrossRotation(async () => firstAnswer(input, init, timeout), timeout)
	}
}

/** Fetches a picture from Google, for the relayed and the resized ones alike. */
export const pictureFetch = createPictureFetch()
