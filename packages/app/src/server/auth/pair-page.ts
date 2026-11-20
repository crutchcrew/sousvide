import { type } from 'arktype'

import { siteOrigin } from '../csrf'
import { HttpError, parseForm } from '../http'
import type { User } from '../user'
import { signInUrl } from './next-path'
import { checkPairingCodeAttempt } from './pairing-access'
import { normalizeUserCode } from './pairing-code'
import { pairings, type PairingView } from './pairings'

const decisionForm = type({
	code: 'string <= 64',
	decision: "'approve' | 'deny'",
}).onUndeclaredKey('delete')

/** The sousvide app's link for this pairing, and whether only a touch screen should show it. */
export interface AppLink {
	href: string
	/** Safari on iPadOS sends a Mac user agent by default, so the page can only tell an iPad by its touch screen. */
	touchOnly: boolean
}

/** What the pair page shows. */
export type PairPageView =
	| { kind: 'enter'; code: string; message: 'invalid' | 'limited' | null }
	| { kind: 'confirm'; pairing: PairingView; appLink: AppLink | null }
	| { kind: 'expired' | 'used' | 'approved' | 'denied' }

export type PairPageResult =
	| { view: PairPageView; status: number }
	| { redirect: string; status: 302 | 303 }

interface PairPageInput {
	request: Request
	url: URL
	user: User | null
	clientAddress: string
	publicOrigin?: string | null
}

/** The link that opens the pairing in the app: on iPhone, and on what may be an iPad. */
export function appLink(
	request: Request,
	userCode: string,
	publicOrigin?: string | null,
): AppLink | null {
	const userAgent = request.headers.get('user-agent') ?? ''
	const iPhoneOrIPad = /\b(?:iPhone|iPad|iPod)\b/u.test(userAgent)

	if (!iPhoneOrIPad && !/\bMacintosh\b/u.test(userAgent)) {
		return null
	}

	const origin = encodeURIComponent(siteOrigin(request, publicOrigin))

	return { href: `sousvide://pair?origin=${origin}&code=${userCode}`, touchOnly: !iPhoneOrIPad }
}

function showPairing(input: PairPageInput, user: User, code: string): PairPageResult {
	if (normalizeUserCode(code) === null) {
		return { view: { kind: 'enter', code, message: 'invalid' }, status: 400 }
	}

	if (checkPairingCodeAttempt(input.request, input.clientAddress, user) !== null) {
		return { view: { kind: 'enter', code, message: 'limited' }, status: 429 }
	}

	const pairing = pairings.open(code)

	if (pairing === null) {
		return { view: { kind: 'expired' }, status: 404 }
	}

	return {
		view: {
			kind: 'confirm',
			pairing,
			appLink: appLink(input.request, pairing.userCode, input.publicOrigin),
		},
		status: 200,
	}
}

async function decide(input: PairPageInput, user: User): Promise<PairPageResult> {
	let form: typeof decisionForm.infer

	try {
		form = await parseForm(input.request, decisionForm, { maxBytes: 1024 })
	} catch (error) {
		if (error instanceof HttpError) {
			return { view: { kind: 'enter', code: '', message: 'invalid' }, status: error.status }
		}

		throw error
	}

	if (checkPairingCodeAttempt(input.request, input.clientAddress, user) !== null) {
		return { view: { kind: 'enter', code: form.code, message: 'limited' }, status: 429 }
	}

	switch (pairings.decide(form.code, user.id, form.decision)) {
		case 'decided': {
			// A reload of the result must not post the decision again.
			const result = form.decision === 'approve' ? 'approved' : 'denied'

			return { redirect: `/pair?result=${result}`, status: 303 }
		}

		case 'not-found': {
			return { view: { kind: 'expired' }, status: 404 }
		}

		case 'already-decided': {
			return { view: { kind: 'used' }, status: 409 }
		}

		default: {
			throw new Error('Unhandled pairing decision')
		}
	}
}

/**
 * `GET /pair[?code=]` shows the TV behind a code for the signed-in user to confirm, or a form to type
 * the code; `POST /pair` approves or denies it. Signed out, both send the visitor to sign-in and back.
 */
export async function pairPage(input: PairPageInput): Promise<PairPageResult> {
	const { request, url, user } = input

	if (user === null) {
		return { redirect: signInUrl(url), status: request.method === 'POST' ? 303 : 302 }
	}

	if (request.method === 'POST') {
		const decided = await decide(input, user)

		return decided
	}

	const result = url.searchParams.get('result')

	if (result === 'approved' || result === 'denied') {
		return { view: { kind: result }, status: 200 }
	}

	const code = url.searchParams.get('code')?.trim() ?? ''

	return code === ''
		? { view: { kind: 'enter', code: '', message: null }, status: 200 }
		: showPairing(input, user, code)
}
