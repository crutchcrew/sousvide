import shaka from '@crutchcrew/shaka'
import type { SabrStreamingAdapter } from 'googlevideo/sabr-streaming-adapter'
import * as v from 'valibot'

const sabrError = v.object({ type: v.literal('sabr.media_serving_enforcement_id_error') })

const errorInfo = v.object({ error: v.object({ sabrError }) })

const enforcementError = v.object({ info: errorInfo })

const attestationStall = v.object({ info: v.object({ sabrAttestationStall: v.literal(true) }) })

/** Shaka wraps adapter errors again when a request fails. */
export function isSabrEnforcementError(error: shaka.util.Error): boolean {
	const data: unknown = error.data

	return (
		Array.isArray(data) &&
		data.some((entry) =>
			entry instanceof shaka.util.Error
				? isSabrEnforcementError(entry)
				: v.is(enforcementError, entry),
		)
	)
}

/** Shaka can wrap the critical empty-response error in another network error. */
export function isSabrAttestationStall(error: shaka.util.Error): boolean {
	const data: unknown = error.data

	return (
		Array.isArray(data) &&
		data.some((entry) =>
			entry instanceof shaka.util.Error
				? isSabrAttestationStall(entry)
				: v.is(attestationStall, entry),
		)
	)
}

/** Googlevideo otherwise carries the previous player response's context into the new session. */
export function resetSabrSession(sabr: SabrStreamingAdapter): void {
	for (const key of ['sabrContexts', 'activeSabrContextTypes', 'initializedFormats']) {
		// oxlint-disable-next-line anti-slop/no-reflect-get -- These googlevideo session fields are absent from its public types; check their runtime contracts before clearing.
		const state: unknown = Reflect.get(sabr, key)

		if (state instanceof Map || state instanceof Set) {
			state.clear()
		}
	}

	if ('lastPlaybackCookie' in sabr) {
		Reflect.set(sabr, 'lastPlaybackCookie', undefined)
	}
}
