import { invariant } from '@crutchcrew/invariant'
import { readUmpVarInt, umpVarIntLength } from '@sousvide/player/ump'
import {
	MediaHeader,
	NextRequestPolicy,
	ReloadPlaybackContext,
	SabrContextUpdate,
	SabrError,
	SabrRedirect,
	StreamProtectionStatus,
	VideoPlaybackAbrRequest,
} from 'googlevideo/protos'

import { reportIgnoredToken } from './po-token'

const SMALL_PART_TYPES = new Set([20, 35, 43, 44, 46, 57, 58])

export function requestNumber(target: URL): number | null {
	const rn = target.searchParams.get('rn')

	return rn !== null && /^\d{1,10}$/u.test(rn) ? Number(rn) : null
}

function requestSummary(request: VideoPlaybackAbrRequest) {
	return {
		playerTimeMs: request.clientAbrState?.playerTimeMs ?? request.mediaStartTimeMs,
		selectedItags: request.initializationFormatIds.map(({ itag }) => itag),
		preferredAudioItags: request.selectedAudioFormatIds.map(({ itag }) => itag),
		preferredVideoItags: request.selectedVideoFormatIds.map(({ itag }) => itag),
		preferredSubtitleItags: request.selectedCaptionFormatIds.map(({ itag }) => itag),
		bufferedRangeCount: request.bufferedRanges.length,
		hasPoToken: (request.streamerContext?.poToken?.length ?? 0) > 0,
		hasPlaybackCookie: (request.streamerContext?.playbackCookie?.length ?? 0) > 0,
	}
}

interface SabrSummary {
	rn: number | null
	status: number
	bytes: number
	ms: number
	parts: Partial<Record<number | 'other', number>>
	sabrError?: { type?: string; code?: number }
	nrp?: { backoffTimeMs?: number }
	sps?: number
	redirect: boolean
	mediaHeaders: {
		itag?: number
		seq?: number
		isInit?: boolean
		durationMs?: string
		startMs?: string
	}[]
	req?: ReturnType<typeof requestSummary>
	scannerError: boolean
	truncated: boolean
}

function isIgnoredTokenResponse(summary: SabrSummary): boolean {
	const { parts, status, scannerError, truncated, sps, req, nrp } = summary

	return (
		status < 400 &&
		!scannerError &&
		!truncated &&
		(nrp?.backoffTimeMs ?? 0) === 0 &&
		(parts[21] ?? 0) === 0 &&
		sps === 2 &&
		req?.hasPoToken === true &&
		Number(req.playerTimeMs) >= 55_000 &&
		[43, 44, 46, 57].every((type) => (parts[type] ?? 0) === 0)
	)
}

export function observeSabr(
	metadata: { method: string; target: URL; body: Uint8Array | undefined; status: number },
	startedAt: number,
): SabrResponseScanner | undefined {
	if (metadata.method !== 'POST' || metadata.target.pathname !== '/videoplayback') {
		return undefined
	}

	return new SabrResponseScanner({ ...metadata, rn: requestNumber(metadata.target) }, startedAt)
}

/** Observes framing only; media and oversized control payloads are skipped without retaining them. */
export class SabrResponseScanner {
	public readonly summary: SabrSummary = {
		rn: null,
		status: 0,
		bytes: 0,
		ms: 0,
		parts: {},
		redirect: false,
		mediaHeaders: [],
		scannerError: false,
		truncated: false,
	}
	private readonly startedAt: number

	private readonly header = new Uint8Array(5)
	private headerLength = 0
	private type: number | undefined
	private remaining = 0
	private payload: Uint8Array | undefined
	private payloadOffset = 0
	private failed = false
	private finished = false
	private protectionFailed = false
	private readonly poToken: Uint8Array | undefined

	public constructor(
		metadata: { rn: number | null; status: number; body: Uint8Array | undefined },
		startedAt = performance.now(),
	) {
		this.startedAt = startedAt
		this.summary.rn = metadata.rn
		this.summary.status = metadata.status

		try {
			const request = VideoPlaybackAbrRequest.decode(metadata.body ?? new Uint8Array())
			this.summary.req = requestSummary(request)
			this.poToken = request.streamerContext?.poToken
		} catch {
			this.summary.scannerError = true
		}
	}

	public push(chunk: Uint8Array): void {
		this.summary.bytes += chunk.byteLength

		if (this.failed) {
			return
		}

		try {
			this.scan(chunk)
		} catch {
			this.failed = true
			this.payload = undefined
			this.summary.scannerError = true
		}
	}

	private scan(chunk: Uint8Array): void {
		let offset = 0

		while (offset < chunk.length) {
			if (this.remaining > 0) {
				const count = Math.min(this.remaining, chunk.length - offset)
				this.payload?.set(chunk.subarray(offset, offset + count), this.payloadOffset)
				this.payloadOffset += count
				this.remaining -= count
				offset += count

				if (this.remaining === 0) {
					this.completePart()
				}
			} else {
				this.header[this.headerLength] = chunk[offset] ?? 0
				this.headerLength += 1
				offset += 1
				const [first] = this.header
				const length = umpVarIntLength(first)

				if (this.headerLength === length) {
					this.headerLength = 0
					this.acceptHeader(readUmpVarInt(this.header))
				}
			}
		}
	}

	private acceptHeader(value: number): void {
		if (this.type === undefined) {
			this.type = value

			return
		}

		const partKey = this.type <= 127 ? this.type : 'other'
		this.summary.parts[partKey] = (this.summary.parts[partKey] ?? 0) + 1
		this.summary.redirect ||= this.type === 43
		this.remaining = value
		this.payloadOffset = 0
		this.payload =
			value <= 4096 && SMALL_PART_TYPES.has(this.type) ? new Uint8Array(value) : undefined

		if (value === 0) {
			this.completePart()
		}
	}

	private completePart(): void {
		const { type, payload } = this
		this.type = undefined
		this.payload = undefined

		if (!payload || type === undefined) {
			return
		}

		switch (type) {
			case 20: {
				const header = MediaHeader.decode(payload)

				if (this.summary.mediaHeaders.length < 20) {
					this.summary.mediaHeaders.push({
						itag: header.formatId?.itag ?? header.itag,
						seq: header.segmentNum,
						isInit: header.isInitializationSegment,
						durationMs: header.durationMs,
						startMs: header.startMs,
					})
				}

				break
			}

			case 35: {
				this.summary.nrp = { backoffTimeMs: NextRequestPolicy.decode(payload).backoffTimeMs }
				break
			}

			case 43: {
				SabrRedirect.decode(payload)
				this.summary.redirect = true
				break
			}

			case 44: {
				const error = SabrError.decode(payload)
				this.summary.sabrError = {
					type: /^sabr\.[a-z_]{1,64}$/u.test(error.type ?? '') ? error.type : 'unknown',
					code: error.code,
				}
				break
			}

			case 46: {
				ReloadPlaybackContext.decode(payload)
				break
			}

			case 57: {
				SabrContextUpdate.decode(payload)
				break
			}

			case 58: {
				this.summary.sps = StreamProtectionStatus.decode(payload).status
				this.protectionFailed ||= this.summary.sps !== 1
				break
			}

			default: {
				break
			}
		}
	}

	public finish(): void {
		if (this.finished) {
			return
		}

		this.finished = true
		this.summary.ms = Math.round(performance.now() - this.startedAt)
		this.summary.truncated = this.headerLength > 0 || this.type !== undefined || this.remaining > 0
		const { parts, status, bytes, scannerError } = this.summary

		if (isIgnoredTokenResponse(this.summary)) {
			reportIgnoredToken(this.poToken)
		}

		if (
			(parts[21] ?? 0) === 0 ||
			status >= 400 ||
			(parts[44] ?? 0) > 0 ||
			(parts[46] ?? 0) > 0 ||
			this.protectionFailed ||
			bytes > 15_000_000 ||
			scannerError
		) {
			invariant.log('[sabr]', JSON.stringify(this.summary))
		}
	}
}
