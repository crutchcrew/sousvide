import { describe, expect, it } from 'bun:test'

import { diagnosticBatch } from './diagnostics'

const qualityEvent = {
	t: 850,
	type: 'quality-levels',
	levels: 3,
	tracks: 6,
	withHeight: 6,
	sourceBelowMinimum: false,
	remote: false,
	remoteState: 'disconnected',
	loadMode: 2,
	trigger: 'streaming',
}

const batch = {
	sessionId: '00000000-0000-4000-8000-000000000000',
	videoId: 'abcdefghijk',
	protocol: 'sabr',
	userAgent: 'test',
	events: [qualityEvent],
}

const requestEvent = {
	t: 900,
	type: 'sabr-request',
	tracks: 0,
	remote: true,
	remoteState: 'connecting',
	activeAudioItag: 140,
	activeVideoItag: 244,
	seenItags: [251, 140],
	sabrErrorType: 'sabr.media_serving_enforcement_id_error',
}

const remoteFields = {
	disableRemotePlayback: true,
	wirelessDisabled: false,
	wireless: false,
	sources: 0,
	currentTime: 12,
	paused: false,
}

describe('player diagnostics', () => {
	it.each(['remote-state', 'airplay-target'])('accepts route diagnostics for %s', (type) => {
		expect(diagnosticBatch.allows({ ...batch, events: [{ t: 1, type, ...remoteFields }] })).toBe(
			true,
		)
	})

	it.each([
		{ disableRemotePlayback: 'true' },
		{ wirelessDisabled: 1 },
		{ wireless: 'false' },
		{ sources: -1 },
		{ sources: 0.5 },
		{ sources: 10_001 },
		{ paused: 0 },
		{ currentTime: '12' },
		{ url: 'https://example.com/private' },
	])('rejects invalid route diagnostic fields: %j', (fields) => {
		for (const type of ['remote-state', 'airplay-target']) {
			expect(
				diagnosticBatch.allows({ ...batch, events: [{ t: 1, type, ...remoteFields, ...fields }] }),
			).toBe(false)
		}
	})

	it('accepts quality-levels diagnostics', () => {
		expect(diagnosticBatch.allows(batch)).toBe(true)
	})

	it.each([
		{ url: 'https://example.com/private' },
		{ levels: -1 },
		{ tracks: 0.5 },
		{ withHeight: 10_001 },
		{ remoteState: 'unknown' },
		{ loadMode: 4 },
		{ trigger: 'unknown' },
	])('rejects unknown keys and unbounded quality diagnostic fields: %j', (fields) => {
		expect(() =>
			diagnosticBatch.assert({ ...batch, events: [{ ...qualityEvent, ...fields }] }),
		).toThrow()
	})

	it('accepts SABR request and remote state diagnostics and enforcement recovery', () => {
		expect(
			diagnosticBatch.allows({
				...batch,
				events: [
					requestEvent,
					{ t: 1, type: 'remote-state', remoteState: 'connected' },
					{ t: 2, type: 'recovery', action: 'sabr-enforcement-reload' },
				],
			}),
		).toBe(true)
	})

	it.each([
		{ seenItags: Array.from({ length: 11 }, () => 140) },
		{ seenItags: ['140'] },
		{ activeAudioItag: -1 },
		{ activeVideoItag: 100_001 },
		{ activeAudioItag: 1.5 },
		{ sabrErrorType: 'x'.repeat(129) },
		{ sabrErrorType: 42 },
	])('rejects unbounded SABR request fields: %j', (fields) => {
		expect(diagnosticBatch.allows({ ...batch, events: [{ ...requestEvent, ...fields }] })).toBe(
			false,
		)
	})
})
