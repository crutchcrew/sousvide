import * as v from 'valibot'

import type { DiagnosticEvent, DiagnosticType } from '../diagnostics'

const connectionInfo = v.object({
	downlink: v.optional(v.number()),
	rtt: v.optional(v.number()),
	saveData: v.optional(v.boolean()),
})

interface PlaybackObservers {
	video: HTMLVideoElement
	signal: AbortSignal
	record: (type: DiagnosticType, fields: Omit<DiagnosticEvent, 't' | 'type'>) => void
	flush: () => void
	snapshot: () => Omit<DiagnosticEvent, 't' | 'type'>
}

export function observePlayback({
	video,
	signal,
	record,
	flush,
	snapshot,
}: PlaybackObservers): void {
	for (const type of ['seeking', 'seeked', 'waiting', 'stalled'] as const) {
		video.addEventListener(
			type,
			() => {
				record(type, snapshot())
			},
			{ signal },
		)
	}

	video.addEventListener(
		'error',
		() => {
			record('video-error', {
				...snapshot(),
				code: video.error?.code,
			})
		},
		{ signal },
	)
	window.addEventListener(
		'pagehide',
		() => {
			flush()
		},
		{ signal },
	)
	document.addEventListener(
		'visibilitychange',
		() => {
			record('visibility', { hidden: document.hidden })

			if (document.hidden) {
				flush()
			}
		},
		{ signal },
	)

	for (const type of ['online', 'offline'] as const) {
		globalThis.addEventListener(
			type,
			() => {
				record(type, { online: navigator.onLine })
			},
			{ signal },
		)
	}

	if ('connection' in navigator && navigator.connection instanceof EventTarget) {
		const { connection } = navigator
		connection.addEventListener(
			'change',
			() => {
				const parsed = v.safeParse(connectionInfo, connection)

				if (parsed.success) {
					record('connection', parsed.output)
				}
			},
			{ signal },
		)
	}
}
