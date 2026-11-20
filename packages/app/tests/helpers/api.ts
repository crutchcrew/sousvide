/** Reading what a route answered, for route specs. */

import { type } from 'arktype'

const errorDocument = type({ error: { code: 'string', message: 'string' } })

export interface Answer {
	status: number
	/** The body as sent; empty for a 204. */
	text: string
	headers: Headers
}

/** The answer of a handler, with its body read once. */
export async function answer(response: Response | Promise<Response>): Promise<Answer> {
	const settled = await response

	return { status: settled.status, headers: settled.headers, text: await settled.text() }
}

/** The `{ error: { code, message } }` a route answered (R10); throws when the body is anything else. */
export function errorOf(text: string): typeof errorDocument.infer {
	return errorDocument.assert(JSON.parse(text))
}
