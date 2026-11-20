import { HttpError } from './http'
import { rawText } from './video-document-next'
import type { PlayabilityStatus, PlayerResponse, VideoDocument } from './video-document-types'

const AGE_STATUSES = new Set([
	'AGE_CHECK_REQUIRED',
	'AGE_VERIFICATION_REQUIRED',
	'CONTENT_CHECK_REQUIRED',
])

const AGE_REASON = /\bage\b/iu

const MEMBERS_REASON = /\bmembers?\b|join this channel/iu

/* A bare "not available" is also how YouTube words a recording that is gone, so it does not name a region. */
const REGION_REASON = /\b(?:country|region)\b|\bin your location\b|\bnot available in your\b/iu

/* The `offerId` of the paywall YouTube shows on a members-only video. */
const MEMBERS_OFFER_ID = 'sponsors_only_video'

function hasDrm(player: PlayerResponse): boolean {
	return (
		(player.streamingData?.drmParams ?? '') !== '' ||
		(player.streamingData?.licenseInfos?.length ?? 0) > 0
	)
}

function refusal(
	player: PlayerResponse,
	status: string,
	reason: string,
): Exclude<PlayabilityStatus, 'ok' | 'drm'> {
	const gate = player.playabilityStatus

	if (
		gate?.desktopLegacyAgeGateReason !== undefined ||
		AGE_STATUSES.has(status) ||
		(status === 'LOGIN_REQUIRED' && AGE_REASON.test(reason))
	) {
		return 'age_restricted'
	}

	if (status === 'LOGIN_REQUIRED') {
		return 'login_required'
	}

	if (status !== 'UNPLAYABLE') {
		return 'unplayable'
	}

	if (
		gate?.errorScreen?.playerLegacyDesktopYpcOfferRenderer?.offerId === MEMBERS_OFFER_ID ||
		MEMBERS_REASON.test(reason)
	) {
		return 'members_only'
	}

	return REGION_REASON.test(reason) ? 'region' : 'unplayable'
}

/**
 * The player's verdict as the native document reports it. A video YouTube says does not exist
 * (`ERROR`) is a 404, and a response with no status at all is a 500; every other refusal is a
 * status of its own, so the client can tell "sign in" from "not in your country".
 */
export function classifyPlayability(player: PlayerResponse): VideoDocument['playability'] {
	const gate = player.playabilityStatus
	const raw = gate?.status
	const reason = gate?.reason ?? rawText(gate?.errorScreen?.playerErrorMessageRenderer?.reason)

	if (raw === undefined) {
		throw new HttpError(500, 'UPSTREAM', 'Video unavailable')
	}

	if (raw === 'ERROR') {
		throw new HttpError(404, 'UPSTREAM', reason === '' ? 'Video unavailable' : reason)
	}

	const hasReason = reason !== ''
	const shown = hasReason ? reason : null

	/* LIVE_STREAM_OFFLINE is an upcoming stream or premiere: the document is complete, there is just nothing to play yet. */
	if (raw === 'OK' || raw === 'LIVE_STREAM_OFFLINE') {
		return { status: raw === 'OK' && hasDrm(player) ? 'drm' : 'ok', reason: shown }
	}

	return { status: refusal(player, raw, reason), reason: shown }
}
