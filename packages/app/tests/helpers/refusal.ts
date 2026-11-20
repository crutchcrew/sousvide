/**
 * What a command refused with: the status and code of the `HttpError` it threw, so a spec matches
 * both in one assertion. Null when it went through; any other error is rethrown.
 */

import { HttpError } from '#/server/http'

export interface Refusal {
	status: number
	code: string
}

/** For a synchronous command. */
export function refusal(run: () => void): Refusal | null {
	try {
		run()
	} catch (error) {
		if (error instanceof HttpError) {
			return { status: error.status, code: error.code }
		}

		throw error
	}

	return null
}

/** For an asynchronous command: pass the promise it returned. */
export async function rejection(pending: Promise<object>): Promise<Refusal | null> {
	try {
		await pending
	} catch (error) {
		if (error instanceof HttpError) {
			return { status: error.status, code: error.code }
		}

		throw error
	}

	return null
}
