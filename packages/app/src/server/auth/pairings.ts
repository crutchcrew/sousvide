import { CryptoHasher } from 'bun'

import { formatUserCode, normalizeUserCode, randomUserCode } from './pairing-code'

/** How long a TV's code stays valid. The TV asks for a new one when it runs out. */
export const PAIRING_TTL_MS = 10 * 60_000

/** How often the TV may poll, in seconds (RFC 8628 `interval`). */
export const PAIRING_INTERVAL_SECONDS = 5

/*
 * A poll that arrives this much sooner than `interval` still counts as on time, so a TV that waits the
 * interval after each answer never trips over network jitter.
 */
const POLL_LEEWAY_MS = 1000

/** Live pairings held at once. Each is a few hundred bytes, and the `pairing` bucket keeps one address far below this. */
const MAX_PAIRINGS = 10_000

export type PairingStatus = 'pending' | 'opened' | 'approved' | 'denied'

/** What the TV said about itself when it asked for a code. */
export interface PairingDevice {
	client: 'tvos'
	deviceName: string
	appVersion: string | null
}

/**
 * A device name as it may be shown next to a sign-in question: each run of white space and control
 * characters is one space, and format, surrogate and private-use characters (zero-width and
 * direction-override ones among them) are gone, so the name can't hide or reorder the text around
 * it. Letters of any script, digits, punctuation and symbols stay. Null when nothing is left.
 */
export function cleanDeviceName(name: string): string | null {
	const cleaned = name
		.replaceAll(/[\p{Cc}\p{Z}]+/gu, ' ')
		.replaceAll(/[\p{Cf}\p{Cs}\p{Co}]+/gu, '')
		.replaceAll(/ {2,}/gu, ' ')
		.trim()

	return cleaned === '' ? null : cleaned
}

/** A pairing as the phone sees it. */
export interface PairingView extends PairingDevice {
	/** Displayed form, `XXXX-XXXX`. */
	userCode: string
	status: PairingStatus
	createdAt: Date
	expiresAt: Date
}

interface Pairing extends PairingDevice {
	/** Canonical form, `XXXXXXXX`. */
	userCode: string
	deviceCodeHash: string
	status: PairingStatus
	createdAt: Date
	expiresAt: Date
	/** The user who approved or denied it. */
	decidedBy: string | null
	lastPolledAt: number | null
}

export interface StartedPairing {
	deviceCode: string
	/** Displayed form, `XXXX-XXXX`. */
	userCode: string
	expiresAt: Date
	interval: number
}

export type PollResult =
	| { status: 'pending' | 'opened' }
	| { status: 'approved'; userId: string; device: PairingDevice }
	| { status: 'denied' | 'expired' }
	| { status: 'slow-down'; retryAfter: number }

export type DecideResult = 'decided' | 'not-found' | 'already-decided'

export interface PairingStore {
	/** A new code for a TV, or null when the store is full of live pairings. */
	start: (device: PairingDevice) => StartedPairing | null
	/** The pairing behind a typed or scanned code, marked `opened` if nobody has decided it yet. */
	open: (userCode: string) => PairingView | null
	/** Approves or denies for `userId`. Repeating the same decision as the same user is not an error. */
	decide: (userCode: string, userId: string, decision: 'approve' | 'deny') => DecideResult
	/** The TV's poll. An approval or denial is answered once, after which the code is gone. */
	poll: (deviceCode: string) => PollResult
	/**
	 * Drops the pairings `userId` approved, so none becomes a session afterwards. Called wherever
	 * all of a user's sessions are revoked: an approval is a session about to be opened.
	 */
	dropApprovedBy: (userId: string) => void
}

function hashDeviceCode(deviceCode: string): string {
	return new CryptoHasher('sha256').update(deviceCode).digest('base64url')
}

function view({ client, deviceName, appVersion, ...pairing }: Pairing): PairingView {
	const { userCode, status, createdAt, expiresAt } = pairing

	return {
		userCode: formatUserCode(userCode),
		client,
		deviceName,
		appVersion,
		status,
		createdAt,
		expiresAt,
	}
}

/** The seconds a TV must still wait before it may poll again, or null when this poll is on time. */
function pollTooSoon({ lastPolledAt }: Pairing, at: number): number | null {
	const due = lastPolledAt === null ? at : lastPolledAt + PAIRING_INTERVAL_SECONDS * 1000

	return at < due - POLL_LEEWAY_MS ? Math.max(1, Math.ceil((due - at) / 1000)) : null
}

/** What a poll on time answers. A decided pairing is answered once; the caller then drops it. */
function pollAnswer({ status, decidedBy, client, deviceName, appVersion }: Pairing): PollResult {
	switch (status) {
		case 'pending':
		case 'opened':
		case 'denied': {
			return { status }
		}

		case 'approved': {
			return decidedBy === null
				? { status: 'expired' }
				: { status, userId: decidedBy, device: { client, deviceName, appVersion } }
		}

		default: {
			throw new Error('Unhandled pairing status')
		}
	}
}

/** Records the phone's decision on `pairing`, unless somebody already made one. */
function applyDecision(
	pairing: Pairing,
	userId: string,
	decision: 'approve' | 'deny',
): DecideResult {
	const status = decision === 'approve' ? 'approved' : 'denied'

	if (pairing.status === 'approved' || pairing.status === 'denied') {
		return pairing.status === status && pairing.decidedBy === userId ? 'decided' : 'already-decided'
	}

	pairing.status = status
	pairing.decidedBy = userId

	return 'decided'
}

/**
 * Pairings live in memory: each lasts ten minutes, so a restart costs a TV at most a new code. The
 * device code is kept only as its hash, as refresh tokens are.
 */
export function createPairingStore({
	now = () => Date.now(),
	maxEntries = MAX_PAIRINGS,
}: { now?: () => number; maxEntries?: number } = {}): PairingStore {
	const byUserCode = new Map<string, Pairing>()
	const userCodeByDevice = new Map<string, string>()

	function remove(pairing: Pairing): void {
		byUserCode.delete(pairing.userCode)
		userCodeByDevice.delete(pairing.deviceCodeHash)
	}

	/** Whether a new pairing fits; a full store drops its expired pairings first, never a live one. */
	function hasRoom(at: number): boolean {
		if (byUserCode.size >= maxEntries) {
			for (const pairing of byUserCode.values()) {
				if (pairing.expiresAt.getTime() <= at) {
					remove(pairing)
				}
			}
		}

		return byUserCode.size < maxEntries
	}

	/** The live pairing for a code in any form; an expired one is dropped on the way. */
	function live(userCode: string | null | undefined): Pairing | null {
		const pairing =
			userCode === null || userCode === undefined ? undefined : byUserCode.get(userCode)

		if (pairing !== undefined && pairing.expiresAt.getTime() <= now()) {
			remove(pairing)

			return null
		}

		return pairing ?? null
	}

	return {
		start(device) {
			const at = now()

			if (!hasRoom(at)) {
				return null
			}

			let userCode = randomUserCode()

			while (byUserCode.has(userCode)) {
				userCode = randomUserCode()
			}

			const deviceCode = crypto
				.getRandomValues(new Uint8Array(32))
				.toBase64({ alphabet: 'base64url', omitPadding: true })

			const pairing: Pairing = {
				...device,
				userCode,
				deviceCodeHash: hashDeviceCode(deviceCode),
				status: 'pending',
				createdAt: new Date(at),
				expiresAt: new Date(at + PAIRING_TTL_MS),
				decidedBy: null,
				lastPolledAt: null,
			}

			byUserCode.set(userCode, pairing)
			userCodeByDevice.set(pairing.deviceCodeHash, userCode)

			return {
				deviceCode,
				userCode: formatUserCode(userCode),
				expiresAt: pairing.expiresAt,
				interval: PAIRING_INTERVAL_SECONDS,
			}
		},

		open(input) {
			const pairing = live(normalizeUserCode(input))

			if (pairing?.status === 'pending') {
				pairing.status = 'opened'
			}

			return pairing && view(pairing)
		},

		decide(input, userId, decision) {
			const pairing = live(normalizeUserCode(input))

			return pairing === null ? 'not-found' : applyDecision(pairing, userId, decision)
		},

		poll(deviceCode) {
			const pairing = live(userCodeByDevice.get(hashDeviceCode(deviceCode)))

			if (pairing === null) {
				return { status: 'expired' }
			}

			const at = now()
			const retryAfter = pollTooSoon(pairing, at)

			if (retryAfter !== null) {
				return { status: 'slow-down', retryAfter }
			}

			pairing.lastPolledAt = at

			if (pairing.status === 'approved' || pairing.status === 'denied') {
				remove(pairing)
			}

			return pollAnswer(pairing)
		},

		dropApprovedBy(userId) {
			for (const pairing of byUserCode.values()) {
				if (pairing.status === 'approved' && pairing.decidedBy === userId) {
					remove(pairing)
				}
			}
		},
	}
}

/** The instance's pairings. */
export const pairings = createPairingStore()
