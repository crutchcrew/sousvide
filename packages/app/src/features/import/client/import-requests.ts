/* The requests of the file-first import: a preview that reads, and a confirmation that saves. */

import { invariant } from '@crutchcrew/invariant'
import * as v from 'valibot'

import type { ImportEvent, ImportPreview, ImportResult, ImportSection } from '#/lib/imports'

const optionalCount = v.optional(v.number())

const previewSchema = v.object({
	format: v.string(),
	counts: v.object({
		subscriptions: v.number(),
		playlists: v.number(),
		history: v.number(),
		watchLater: optionalCount,
		liked: optionalCount,
		dislikes: optionalCount,
		hiddenChannels: optionalCount,
		hiddenVideos: optionalCount,
	}),
	positions: optionalCount,
	errors: v.array(v.string()),
})

const failureSchema = v.object({ error: v.object({ code: v.string(), message: v.string() }) })

export type PreviewOutcome =
	| { kind: 'found'; preview: ImportPreview }
	/** No parser claims the file; not an error of the request. */
	| { kind: 'unrecognized' }
	| { kind: 'failed'; message: string }
	| { kind: 'cancelled' }

/** The server's message for a failed request, or the status when it sent none. */
export async function responseFailure(response: Response): Promise<string> {
	const body = v.safeParse(failureSchema, await response.json().catch(() => null))

	return body.success ? body.output.error.message : `The server answered HTTP ${response.status}`
}

/** Uploads the file to be read, not imported: the server recognizes it and counts what it holds. */
export async function requestPreview(body: Blob, signal: AbortSignal): Promise<PreviewOutcome> {
	try {
		const response = await fetch('/api/imports/preview', { method: 'POST', body, signal })

		if (response.ok) {
			const found = v.safeParse(previewSchema, await response.json().catch(() => null))

			return found.success
				? { kind: 'found', preview: found.output }
				: { kind: 'failed', message: 'The server’s answer could not be read' }
		}

		const failure = v.safeParse(failureSchema, await response.json().catch(() => null))

		if (failure.success && failure.output.error.code === 'UNRECOGNIZED_FORMAT') {
			return { kind: 'unrecognized' }
		}

		return {
			kind: 'failed',
			message: failure.success
				? failure.output.error.message
				: `Reading failed (HTTP ${response.status})`,
		}
	} catch {
		return signal.aborted
			? { kind: 'cancelled' }
			: {
					kind: 'failed',
					message: 'Could not reach the server. Check your connection and try again',
				}
	}
}

/** The confirming upload: the server reads the file again and saves only the chosen kinds. */
export async function requestImport(
	body: Blob,
	selected: readonly ImportSection[],
	signal: AbortSignal,
): Promise<Response> {
	const response = await fetch(`/api/imports/auto?types=${selected.join(',')}`, {
		method: 'POST',
		body,
		signal,
	})

	return response
}

/** Stops the feed warm-up that follows an import; what was saved stays. */
export async function cancelWarming(): Promise<void> {
	await fetch('/api/imports/status', { method: 'DELETE' }).catch(() => null)
}

export type ImportProgress = Extract<ImportEvent, { type: 'progress' }>['progress']

/**
 * Follows an NDJSON import stream (`ImportEvent`). The rows are saved once `result` arrives, so a
 * stream that breaks after that still ends with the result: the server keeps warming on its own.
 */
export async function readEvents(
	body: ReadableStream<Uint8Array>,
	onWarming: (result: ImportResult, progress: ImportProgress | null) => void,
): Promise<ImportResult> {
	let result: ImportResult | null = null
	let buffered = ''

	try {
		const reader = body.getReader()
		const decoder = new TextDecoder()

		// oxlint-disable-next-line eslint/no-await-in-loop
		for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) {
			const lines = (buffered + decoder.decode(chunk.value, { stream: true })).split('\n')
			buffered = lines.pop() ?? ''

			for (const line of lines.filter(Boolean)) {
				// SAFETY: the endpoint emits one `ImportEvent` JSON object per line.
				// oxlint-disable-next-line typescript/no-unsafe-type-assertion
				const event = JSON.parse(line) as ImportEvent

				if (event.type === 'result') {
					;({ result } = event)
				}

				if (result !== null && event.type !== 'ready') {
					onWarming(result, event.type === 'progress' ? event.progress : null)
				}
			}
		}
	} catch (error) {
		if (result === null) {
			throw error
		}
	}

	invariant(result, 'Import stream ended without a result')

	return result
}
