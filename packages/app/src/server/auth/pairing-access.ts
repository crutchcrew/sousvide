import { siteOrigin } from '../csrf'
import { checkLimits, clientIp, pairingCodeChecks } from '../limits'
import type { User } from '../user'
import type { PairingView } from './pairings'

/** The pairing as `GET /api/auth/pairings/:userCode` answers it. */
export interface PairingBody {
	userCode: string
	client: PairingView['client']
	deviceName: string
	appVersion: string | null
	createdAt: string
	expiresAt: string
	status: PairingView['status']
}

/** The page the phone opens, and the same page with the code filled in (what the QR code holds). */
export interface VerificationUrls {
	verificationUrl: string
	verificationUrlComplete: string
}

export function pairingBody({
	userCode,
	client,
	deviceName,
	appVersion,
	createdAt,
	expiresAt,
	status,
}: PairingView): PairingBody {
	return {
		userCode,
		client,
		deviceName,
		appVersion,
		createdAt: createdAt.toISOString(),
		expiresAt: expiresAt.toISOString(),
		status,
	}
}

/** The URLs for a code, on the instance's public origin. */
export function verificationUrls(
	request: Request,
	userCode: string,
	publicOrigin?: string | null,
): VerificationUrls {
	const verificationUrl = `${siteOrigin(request, publicOrigin)}/pair`

	return {
		verificationUrl,
		verificationUrlComplete: `${verificationUrl}?code=${encodeURIComponent(userCode)}`,
	}
}

/**
 * Spends one try at a pairing code for `user` at the request's address, before the code is even read,
 * so a wrong guess costs the same as a right one. Returns the `Retry-After` in seconds when over a limit.
 */
export function checkPairingCodeAttempt(
	request: Request,
	clientAddress: string,
	user: Pick<User, 'id'>,
): number | null {
	return checkLimits(...pairingCodeChecks(clientIp(request, clientAddress), user.id))
}
