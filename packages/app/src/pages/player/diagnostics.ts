import { invariant } from '@crutchcrew/invariant'

import { diagnosticBatch } from '#/features/player/diagnostics'
import { HttpError, parseJson, route } from '#/server/http'
import { BODY_LIMITS, checkLimits, LIMITS, tooManyRequests } from '#/server/limits'

export const POST = route.authorized('user', async ({ request, user }) => {
	if (!user.preferences.playbackDiagnostics) {
		throw new HttpError(403, 'DIAGNOSTICS_DISABLED', 'Playback diagnostics are disabled')
	}

	const retryAfter = checkLimits([
		`user:${user.id}:playbackDiagnostics`,
		LIMITS.playbackDiagnostics,
		`user:${user.id}`,
	])

	if (retryAfter !== null) {
		return tooManyRequests(retryAfter)
	}

	const { events, ...context } = await parseJson(request, diagnosticBatch, {
		maxBytes: BODY_LIMITS.playbackDiagnostics,
	})

	for (const event of events) {
		invariant.log('[playback-diag]', JSON.stringify({ userId: user.id, ...context, ...event }))
	}

	return Response.json({ accepted: events.length })
})
