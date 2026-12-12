import { type } from 'arktype'
import type { APIRoute } from 'astro'

import { noStore } from '../../../../server/auth/app-session-response'
import { cleanDeviceName } from '../../../../server/auth/device-name'
import { verificationUrls } from '../../../../server/auth/pairing-access'
import { PAIRING_TTL_MS, pairings } from '../../../../server/auth/pairings'
import { HttpError, parseJson, route } from '../../../../server/http'
import {
	checkLimits,
	clientIp,
	pairingStartChecks,
	tooManyRequests,
} from '../../../../server/limits'

const pairingBody = type({
	client: "'tvos'",
	deviceName: '0 < string <= 64',
	'appVersion?': 'string <= 32',
}).onUndeclaredKey('delete')

/**
 * `POST /api/auth/pairings`: a TV asks for a code to show (RFC 8628 device authorization). Only a
 * signed-in phone can turn the code into a session, so this needs no credentials.
 */
export const POST: APIRoute = route.public(async ({ request, clientAddress }) => {
	const retryAfter = checkLimits(...pairingStartChecks(clientIp(request, clientAddress)))

	if (retryAfter !== null) {
		return noStore(tooManyRequests(retryAfter))
	}

	const body = await parseJson(request, pairingBody, { maxBytes: 1024 })
	// The phone shows this name beside the question it asks, so it holds printable text only.
	const deviceName = cleanDeviceName(body.deviceName)

	if (deviceName === null) {
		throw new HttpError(400, 'INVALID_BODY', 'deviceName must contain printable characters')
	}

	const started = pairings.start({
		client: body.client,
		deviceName,
		appVersion: body.appVersion ?? null,
	})

	if (started === null) {
		throw new HttpError(503, 'SERVER_BUSY', 'Too many pairings at once. Try again shortly')
	}

	return noStore(
		Response.json(
			{
				deviceCode: started.deviceCode,
				userCode: started.userCode,
				...verificationUrls(request, started.userCode),
				expiresAt: started.expiresAt.toISOString(),
				expiresIn: PAIRING_TTL_MS / 1000,
				interval: started.interval,
			},
			{ status: 201 },
		),
	)
})
