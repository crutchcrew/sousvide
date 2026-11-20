/**
 * Raw responses for the hourly parser canary's own YouTube calls, made inside
 * `canaryResponses.run(...)`. Only these calls retain bodies as fixture material if a response
 * shape changes; every other request pays just one `getStore()` check.
 * @module
 */

import { AsyncLocalStorage } from 'node:async_hooks'

interface RawResponse {
	url: string
	status: number
	body: unknown
}

/**
 * Scopes capture to the hourly parser canary's YouTube calls via `canaryResponses.run(...)`,
 * keeping concurrent user requests out of the raw fixture collection.
 */
export const canaryResponses = new AsyncLocalStorage<RawResponse[]>()

/**
 * Retains a raw body for shape-change fixtures only inside the parser canary's scope.
 * Other requests return after one `getStore()` check, without cloning or reading the body.
 */
export async function captureResponse(response: Response): Promise<void> {
	const responses = canaryResponses.getStore()

	if (!responses) {
		return
	}

	const text = await response.clone().text()
	let body: unknown = text

	try {
		body = JSON.parse(text)
	} catch {
		// RSS, HTML challenges and player scripts are stored losslessly as JSON strings.
	}

	responses.push({ url: response.url, status: response.status, body })
}
