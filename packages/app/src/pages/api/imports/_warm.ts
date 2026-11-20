import { invariant } from '@crutchcrew/invariant'

import { warmFeeds } from '#/features/feed/server/feed'
import type { ImportEvent, ImportProgress, ImportResult } from '#/lib/imports'
import { trackWarming } from '#/server/import-warming'
import type { User } from '#/server/user'

/** Fetches the new subscriptions' channels and feeds; `DELETE /api/imports/status` cancels it. */
export async function warmAfterImport(
	user: User,
	onProgress: (progress: ImportProgress) => void,
): Promise<void> {
	await trackWarming(
		user.id,
		async (report, signal) => {
			await warmFeeds(user, report, undefined, signal)
		},
		onProgress,
	)
}

/**
 * Streams the saved result, then `warm`'s progress, as NDJSON (see `ImportEvent`). `warm` runs
 * detached from the response, so a user who navigates away mid-way still lands on warm pages.
 */
export function warmingResponse(
	result: ImportResult,
	warm: (onProgress: (progress: ImportProgress) => void) => Promise<void>,
): Response {
	const encoder = new TextEncoder()
	let open = true

	const body = new ReadableStream<Uint8Array>({
		start(controller) {
			// oxlint-disable-next-line eslint/func-style
			const send = (event: ImportEvent) => {
				if (open) {
					controller.enqueue(encoder.encode(`${JSON.stringify(event)}\n`))
				}
			}

			send({ type: 'result', result })
			warm((progress) => {
				send({ type: 'progress', progress })
			})
				.catch((error) => {
					invariant.error('[import] warming feeds failed:', error)
				})
				.finally(() => {
					send({ type: 'ready' })

					if (open) {
						controller.close()
					}

					open = false
				})
		},
		cancel() {
			open = false
		},
	})

	return new Response(body, {
		headers: { 'Content-Type': 'application/x-ndjson', 'Cache-Control': 'no-store' },
	})
}
