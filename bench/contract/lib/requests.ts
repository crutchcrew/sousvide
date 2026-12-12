/* Sends a script's step to a stack and reads the answer back in a comparable form. */
import { gunzipSync } from 'bun'

import type { As, Step } from './script'
import { ORIGIN, type Running } from './stacks'
import { byCodeUnits, type Captured, substitute } from './text'
import type { Credentials } from './users'

/** Headers that differ by transport, not by what answered. */
const IGNORED_HEADERS = new Set([
	'date',
	'content-length',
	'transfer-encoding',
	'connection',
	'keep-alive',
])

export interface Answer {
	status: number
	/** Sorted `[name, value]` pairs, transport headers left out. */
	headers: [string, string][]
	/** The body, decoded (and normalised, once `send` returns it). */
	body: string
}

function authorize(headers: Headers, step: Step, credentials: Credentials): void {
	const as: As = step.as ?? 'alice'

	if (as === 'invidious') {
		headers.set('authorization', `Bearer ${credentials.invidious}`)
	} else if (as === 'garbage') {
		headers.set('authorization', 'Bearer not-a-token')
	} else if (as !== 'anonymous') {
		if (step.bearer === true) {
			headers.set('authorization', `Bearer ${credentials[as]}`)
		} else {
			headers.set('cookie', `at=${credentials[as]}`)
		}
	}
}

function requestHeaders(step: Step, credentials: Credentials, captured: Captured): Headers {
	const headers = new Headers({ 'accept-encoding': 'gzip', host: 'sousvide.test' })

	if (!['GET', 'HEAD', 'OPTIONS'].includes(step.method ?? 'GET')) {
		headers.set('origin', ORIGIN)
	}

	authorize(headers, step, credentials)

	if (step.json !== undefined) {
		headers.set('content-type', 'application/json')
	}

	for (const [name, value] of Object.entries(step.headers ?? {})) {
		if (value === null) {
			headers.delete(name)
		} else {
			headers.set(name, substitute(value, captured))
		}
	}

	return headers
}

function compareHeaders(left: [string, string], right: [string, string]): number {
	return byCodeUnits(`${left[0]}\n${left[1]}`, `${right[0]}\n${right[1]}`)
}

export interface Exchange {
	stack: Running
	step: Step
	credentials: Credentials
	/** What the stack captured so far; this step's captures are added to it. */
	captured: Captured
	/** The stack's `normaliser` (`lib/text.ts`). */
	normalise: (text: string) => string
}

function requestBody(step: Step, captured: Captured): string | Uint8Array | undefined {
	if (step.text instanceof Uint8Array) {
		return step.text
	}

	const body = step.json === undefined ? step.text : JSON.stringify(step.json)

	return body === undefined ? undefined : substitute(body, captured)
}

/** Reads `step.capture` out of the answer as it came. */
function capture(step: Step, answer: Answer, captured: Captured): void {
	for (const [name, read] of Object.entries(step.capture ?? {})) {
		const value = read(answer)

		if (value === undefined || value === '') {
			throw new Error(`${step.name}: nothing to capture as ${name} in ${answer.body}`)
		}

		captured.set(name, value)
	}
}

/** One request, one answer. */
export async function send({
	stack,
	step,
	credentials,
	captured,
	normalise,
}: Exchange): Promise<Answer> {
	const response = await fetch(`${stack.url}${substitute(step.path, captured)}`, {
		method: step.method ?? 'GET',
		headers: requestHeaders(step, credentials, captured),
		body: step.bytes ?? requestBody(step, captured),
		redirect: 'manual',
		// Bun extension: the bytes as sent, so the encoding is compared too
		decompress: false,
		signal: AbortSignal.timeout(15_000),
	})

	const raw = new Uint8Array(await response.arrayBuffer())
	const gzipped = response.headers.get('content-encoding') === 'gzip' && raw.length > 0
	const decoded = gzipped ? gunzipSync(raw) : raw
	const headers: [string, string][] = []

	response.headers.forEach((value, name) => {
		if (!IGNORED_HEADERS.has(name) && name !== 'set-cookie') {
			headers.push([name, value])
		}
	})

	for (const cookie of response.headers.getSetCookie()) {
		headers.push(['set-cookie', cookie])
	}

	const answer = { status: response.status, headers, body: new TextDecoder().decode(decoded) }

	capture(step, answer, captured)

	return {
		status: answer.status,
		headers: headers
			.map(([name, value]): [string, string] => [name, normalise(value)])
			.toSorted(compareHeaders),
		body: normalise(answer.body),
	}
}
