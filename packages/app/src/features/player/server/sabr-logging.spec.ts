// oxlint-disable eslint/max-lines -- The describe wrapper pushed this file past the limit.

import { afterEach, beforeEach, describe, expect, it, spyOn } from 'bun:test'

import { invariant } from '@crutchcrew/invariant'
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
import { CompositeBuffer, UmpWriter } from 'googlevideo/ump'

import * as poToken from './po-token'
import { requestNumber, SabrResponseScanner } from './sabr-logging'

function ump(parts: [number, Uint8Array][]): Uint8Array {
	const buffer = new CompositeBuffer()
	const writer = new UmpWriter(buffer)

	for (const [type, payload] of parts) {
		writer.write(type, payload)
	}

	const bytes = new Uint8Array(buffer.getLength())
	let offset = 0

	for (const chunk of buffer.chunks) {
		bytes.set(chunk, offset)
		offset += chunk.length
	}

	return bytes
}

const requestBody = VideoPlaybackAbrRequest.encode({
	clientAbrState: { playerTimeMs: '12345' },
	initializationFormatIds: [{ itag: 248 }],
	selectedAudioFormatIds: [{ itag: 251 }],
	selectedVideoFormatIds: [{ itag: 248 }],
	selectedCaptionFormatIds: [],
	ssapPlaybackInfos: [],
	bufferedRanges: [
		{
			formatId: { itag: 248 },
			startTimeMs: '0',
			durationMs: '5000',
			startSegmentIndex: 0,
			endSegmentIndex: 1,
		},
	],
	streamerContext: {
		poToken: new TextEncoder().encode('secret-po-token'),
		playbackCookie: new TextEncoder().encode('secret-cookie'),
		sabrContexts: [],
		unsentSabrContexts: [],
	},
	field1000: [],
	partialSegments: [],
}).finish()

function scanner(status = 200): SabrResponseScanner {
	return new SabrResponseScanner({ rn: 7, status, body: requestBody })
}

const controlResponse = ump([
	[
		20,
		MediaHeader.encode({
			itag: 248,
			segmentNum: 9,
			durationMs: '5000',
			startMs: '45000',
		}).finish(),
	],
	[21, new Uint8Array(17_000).fill(255)],
	[20, MediaHeader.encode({ formatId: { itag: 251 }, isInitializationSegment: true }).finish()],
	[
		35,
		NextRequestPolicy.encode({
			backoffTimeMs: 123,
			playbackCookie: new TextEncoder().encode('secret-policy-cookie'),
		}).finish(),
	],
	[43, SabrRedirect.encode({ url: 'https://secret.googlevideo.com/?token=secret' }).finish()],
	[44, SabrError.encode({ type: 'sabr.malformed_config', code: 2 }).finish()],
	[
		46,
		ReloadPlaybackContext.encode({
			reloadPlaybackParams: { token: 'secret-reload' },
		}).finish(),
	],
	[57, SabrContextUpdate.encode({ value: new TextEncoder().encode('secret-context') }).finish()],
	[58, StreamProtectionStatus.encode({ status: 2 }).finish()],
])

describe('SABR logging', () => {
	describe('ignored attestation', () => {
		beforeEach(() => {
			spyOn(poToken, 'reportIgnoredToken').mockImplementation(() => {
				/* Observe detections without changing the shared minter. */
			})
			spyOn(invariant, 'log').mockImplementation(() => {
				/* Capture diagnostics without writing test output. */
			})
		})

		afterEach(() => {
			spyOn(poToken, 'reportIgnoredToken').mockRestore()
			spyOn(invariant, 'log').mockRestore()
		})

		it.each(
			(
				[
					['refused token', 200, 2, '55000', true, undefined, true],
					['media', 200, 2, '60000', true, 21, false],
					['accepted token', 200, 1, '60000', true, undefined, false],
					['early playback', 200, 2, '54999', true, undefined, false],
					['missing token', 200, 2, '60000', false, undefined, false],
					['HTTP error', 400, 2, '60000', true, undefined, false],
					['redirect', 200, 2, '60000', true, 43, false],
					['SABR error', 200, 2, '60000', true, 44, false],
					['reload', 200, 2, '60000', true, 46, false],
					['context update', 200, 2, '60000', true, 57, false],
					['positive backoff', 200, 2, '60000', true, 35, false],
				] satisfies [string, number, number, string, boolean, number | undefined, boolean][]
			).map(([name, status, protectionStatus, playerTimeMs, hasPoToken, extraPart, expected]) => ({
				name,
				status,
				protectionStatus,
				playerTimeMs,
				hasPoToken,
				extraPart,
				expected,
			})),
		)(
			'reports only refused attestation ($name)',
			({ status, protectionStatus, playerTimeMs, hasPoToken, extraPart, expected }) => {
				const request = VideoPlaybackAbrRequest.decode(requestBody)

				const body = VideoPlaybackAbrRequest.encode({
					...request,
					clientAbrState: { ...request.clientAbrState, playerTimeMs },
					streamerContext: {
						poToken: hasPoToken ? new Uint8Array([1]) : new Uint8Array(),
						sabrContexts: [],
						unsentSabrContexts: [],
					},
				}).finish()

				const observer = new SabrResponseScanner({ rn: 7, status, body })

				const parts: [number, Uint8Array][] = [
					[58, StreamProtectionStatus.encode({ status: protectionStatus }).finish()],
				]

				if (extraPart !== undefined) {
					parts.push([
						extraPart,
						extraPart === 35
							? NextRequestPolicy.encode({ backoffTimeMs: 1 }).finish()
							: new Uint8Array(),
					])
				}

				observer.push(ump(parts))
				observer.finish()
				observer.finish()
				expect(poToken.reportIgnoredToken).toHaveBeenCalledTimes(expected ? 1 : 0)

				if (expected) {
					expect(poToken.reportIgnoredToken).toHaveBeenCalledWith(new Uint8Array([1]))
				}
			},
		)

		it.each(['malformed', 'truncated'])('ignores a %s response', (kind) => {
			const request = VideoPlaybackAbrRequest.decode(requestBody)

			const body = VideoPlaybackAbrRequest.encode({
				...request,
				clientAbrState: { playerTimeMs: '60000' },
			}).finish()

			const observer = new SabrResponseScanner({ rn: 7, status: 200, body })

			const response = ump([
				[58, StreamProtectionStatus.encode({ status: 2 }).finish()],
				[35, new Uint8Array([255])],
			])

			observer.push(kind === 'truncated' ? response.subarray(0, -1) : response)
			observer.finish()
			expect(poToken.reportIgnoredToken).not.toHaveBeenCalled()
		})
	})

	it.each([1, 2, 7, 127, 4093])(
		'scans control parts and media split into %i-byte chunks',
		(size) => {
			const bytes = controlResponse

			const observer = scanner()

			const log = spyOn(invariant, 'log').mockImplementation(() => {
				/* Capture diagnostics without writing test output. */
			})

			try {
				for (let offset = 0; offset < bytes.length; offset += size) {
					observer.push(bytes.subarray(offset, offset + size))
				}

				observer.finish()
				observer.finish()
				expect(observer.summary).toMatchObject({
					rn: 7,
					status: 200,
					bytes: bytes.length,
					parts: { 20: 2, 21: 1, 35: 1, 43: 1, 44: 1, 46: 1, 57: 1, 58: 1 },
					sabrError: { type: 'sabr.malformed_config', code: 2 },
					nrp: { backoffTimeMs: 123 },
					sps: 2,
					redirect: true,
					scannerError: false,
					truncated: false,
					mediaHeaders: [
						{ itag: 248, seq: 9, isInit: undefined, durationMs: '5000', startMs: '45000' },
						{ itag: 251, isInit: true },
					],
					req: {
						playerTimeMs: '12345',
						selectedItags: [248],
						preferredAudioItags: [251],
						preferredVideoItags: [248],
						preferredSubtitleItags: [],
						bufferedRangeCount: 1,
						hasPoToken: true,
						hasPlaybackCookie: true,
					},
				})
				expect(log).toHaveBeenCalledTimes(1)
				expect(JSON.stringify(log.mock.calls)).not.toContain('secret')
			} finally {
				log.mockRestore()
			}
		},
	)

	it.each([
		[
			200,
			[
				[20, MediaHeader.encode({ itag: 248 }).finish()],
				[20, MediaHeader.encode({ itag: 251 }).finish()],
				[21, new Uint8Array(128)],
			],
			false,
		],
		[
			200,
			[
				[21, new Uint8Array(128)],
				[58, StreamProtectionStatus.encode({ status: 1 }).finish()],
			],
			false,
		],
		[400, [[21, new Uint8Array(1)]], true],
		[200, [], true],
		[
			200,
			[
				[46, new Uint8Array()],
				[21, new Uint8Array(1)],
			],
			true,
		],
		[
			200,
			[
				[58, StreamProtectionStatus.encode({ status: 3 }).finish()],
				[21, new Uint8Array(1)],
			],
			true,
		],
		[200, [[21, new Uint8Array(15_000_001)]], true],
	] satisfies [number, [number, Uint8Array][], boolean][])(
		'logs only noteworthy responses (%i)',
		(status, parts, logs) => {
			const log = spyOn(invariant, 'log').mockImplementation(() => {
				/* Capture diagnostics without writing test output. */
			})

			try {
				const observer = scanner(status)
				observer.push(ump(parts))
				observer.finish()
				expect(log).toHaveBeenCalledTimes(logs ? 1 : 0)
			} finally {
				log.mockRestore()
			}
		},
	)

	it('skips oversized control parts, caps media headers and counts unknown/empty parts', () => {
		const observer = scanner()

		observer.push(
			ump([
				[43, new Uint8Array(4097).fill(255)],
				[999, new Uint8Array()],
				...Array.from({ length: 25 }, (): [number, Uint8Array] => [
					20,
					MediaHeader.encode({ itag: 248 }).finish(),
				]),
				[21, new Uint8Array(2_100_000)],
			]),
		)
		expect(observer.summary).toMatchObject({
			parts: { 20: 25, 21: 1, 43: 1, other: 1 },
			scannerError: false,
		})
		expect(observer.summary.mediaHeaders).toHaveLength(20)
	})

	it('contains decoding failures, continues byte accounting and emits one safe log', () => {
		const observer = scanner()

		const log = spyOn(invariant, 'log').mockImplementation(() => {
			/* Capture diagnostics without writing test output. */
		})

		try {
			observer.push(ump([[44, new Uint8Array([255])]]))
			observer.finish()
			expect(observer.summary.scannerError).toBe(true)
			expect(log).toHaveBeenCalledTimes(1)
		} finally {
			log.mockRestore()
		}
	})

	it('does not log a normal reply cut midway through a media part', () => {
		const observer = scanner()

		const log = spyOn(invariant, 'log').mockImplementation(() => {
			/* Capture diagnostics without writing test output. */
		})

		try {
			const bytes = ump([
				[20, MediaHeader.encode({ itag: 248 }).finish()],
				[58, StreamProtectionStatus.encode({ status: 1 }).finish()],
				[21, new Uint8Array(128)],
			])

			observer.push(bytes.subarray(0, -20))
			observer.finish()
			expect(observer.summary).toMatchObject({ truncated: true, scannerError: false })
			expect(log).toHaveBeenCalledTimes(0)
		} finally {
			log.mockRestore()
		}
	})

	it('logs a SABR error before a reply is cut midway through a media part', () => {
		const observer = scanner()

		const log = spyOn(invariant, 'log').mockImplementation(() => {
			/* Capture diagnostics without writing test output. */
		})

		try {
			const bytes = ump([
				[20, MediaHeader.encode({ itag: 248 }).finish()],
				[58, StreamProtectionStatus.encode({ status: 1 }).finish()],
				[44, SabrError.encode({ type: 'sabr.malformed_config', code: 2 }).finish()],
				[21, new Uint8Array(128)],
			])

			observer.push(bytes.subarray(0, -20))
			observer.finish()
			expect(observer.summary).toMatchObject({
				truncated: true,
				scannerError: false,
				sabrError: { type: 'sabr.malformed_config', code: 2 },
			})
			expect(log).toHaveBeenCalledTimes(1)
		} finally {
			log.mockRestore()
		}
	})

	it('redacts unexpected error strings and nonnumeric request numbers', () => {
		const observer = scanner()

		observer.push(
			ump([[44, SabrError.encode({ type: 'https://secret/?token=secret', code: 2 }).finish()]]),
		)
		expect(observer.summary.sabrError).toEqual({ type: 'unknown', code: 2 })
		expect(requestNumber(new URL('https://example.com/?rn=secret'))).toBeNull()
		expect(requestNumber(new URL('https://example.com/?rn=123'))).toBe(123)
	})
})
