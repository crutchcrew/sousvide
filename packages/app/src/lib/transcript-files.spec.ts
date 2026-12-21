import { describe, expect, it } from 'bun:test'

import { transcriptTrackFactory } from '@sousvide/player/testing/factories/transcript'

import { transcriptFile, transcriptFileName } from './transcript-files'

const cues = [
	{ startMs: 0, durationMs: 1500, text: 'Hello & welcome' },
	{ startMs: 1000, durationMs: 2000, text: 'a <b> tag --> here' },
	{ startMs: 3_723_004, durationMs: 1000, text: 'past an hour' },
]

describe('transcript files', () => {
	it('writes WebVTT, escaped, with each cue cut at the start of the next', () => {
		expect(transcriptFile(cues, 'vtt')).toBe(
			[
				'WEBVTT',
				'',
				'00:00:00.000 --> 00:00:01.000',
				'Hello &amp; welcome',
				'',
				'00:00:01.000 --> 00:00:03.000',
				'a &lt;b&gt; tag --&gt; here',
				'',
				'01:02:03.004 --> 01:02:04.004',
				'past an hour',
				'',
			].join('\n'),
		)
	})

	it('writes SubRip, numbered from 1, with a comma before the milliseconds', () => {
		expect(transcriptFile(cues, 'srt')).toBe(
			[
				'1',
				'00:00:00,000 --> 00:00:01,000',
				'Hello & welcome',
				'',
				'2',
				'00:00:01,000 --> 00:00:03,000',
				'a <b> tag --> here',
				'',
				'3',
				'01:02:03,004 --> 01:02:04,004',
				'past an hour',
				'',
			].join('\n'),
		)
	})

	it('writes plain text, a line per cue', () => {
		expect(transcriptFile(cues, 'txt')).toBe('Hello & welcome\na <b> tag --> here\npast an hour\n')
	})

	it('keeps a cue whole when the next one starts at the same time', () => {
		const same = [
			{ startMs: 0, durationMs: 1000, text: 'one' },
			{ startMs: 0, durationMs: 1000, text: 'two' },
		]

		expect(transcriptFile(same, 'srt')).toContain('00:00:00,000 --> 00:00:01,000\none')
	})

	it('runs a cue with no duration to the next later start, or for 2 s when it is the last', () => {
		const untimed = [
			{ startMs: 1000, durationMs: 0, text: 'one' },
			{ startMs: 3000, durationMs: 0, text: 'two' },
		]

		expect(transcriptFile(untimed, 'vtt')).toContain(
			'00:00:01.000 --> 00:00:03.000\none\n\n00:00:03.000 --> 00:00:05.000\ntwo',
		)
		expect(transcriptFile(untimed, 'srt')).toContain(
			'00:00:01,000 --> 00:00:03,000\none\n\n2\n00:00:03,000 --> 00:00:05,000\ntwo',
		)
	})

	it('writes an empty track as a bare header', () => {
		expect(transcriptFile([], 'vtt')).toBe('WEBVTT\n')
		expect(transcriptFile([], 'srt')).toBe('')
		expect(transcriptFile([], 'txt')).toBe('')
	})

	it('names the file after the title and the track', () => {
		const track = transcriptTrackFactory.build()

		expect(
			transcriptFileName({
				title: 'How it works: part 1/2?',
				videoId: 'abc',
				track,
				format: 'vtt',
			}),
		).toBe('How it works part 1 2 [en].vtt')
		expect(
			transcriptFileName({
				title: null,
				videoId: 'abc',
				track: transcriptTrackFactory.build({ kind: 'asr' }),
				format: 'srt',
			}),
		).toBe('abc [en, auto-generated].srt')
		expect(transcriptFileName({ title: ' / ', videoId: 'abc', track, format: 'txt' })).toBe(
			'abc [en].txt',
		)
	})
})
