import { describe, expect, it } from 'bun:test'

import {
	channelIdParam,
	playlistIdParam,
	queryEnum,
	queryInt,
	queryString,
	videoIdParam,
} from './http-params'

describe('http-params', () => {
	describe('queryString', () => {
		const url = new URL(
			'https://example.test/?q=hello&hl=en&region=US&fields=x&pretty=1&thin_mode=true&other=x',
		)

		it('returns the value of a parameter that is present', () => {
			expect(queryString(url, 'q')).toBe('hello')
		})

		it('returns null for a missing parameter, whatever else the client sent', () => {
			expect(queryString(url, 'missing')).toBeNull()
		})
	})

	describe('queryInt', () => {
		it('returns the default when the parameter is missing', () => {
			const url = new URL('https://example.test/?hl=en&pretty=1')

			expect(queryInt(url, 'page', { min: 1, max: 100, default: 1 })).toBe(1)
		})

		it.each([1, 100])('accepts integer boundary %s', (page) => {
			expect(
				queryInt(new URL(`https://example.test/?page=${page}`), 'page', {
					min: 1,
					max: 100,
					default: 1,
				}),
			).toBe(page)
		})

		it.each(['', '1.5', 'abc', '1x', '1e2', '0x10', 'Infinity', '0', '101', '9007199254740993'])(
			'rejects invalid page %s',
			(page) => {
				const url = new URL(`https://example.test/?page=${page}`)

				expect(() => queryInt(url, 'page', { min: 1, max: 100, default: 1 })).toThrow(
					expect.objectContaining({ status: 400, code: 'BAD_REQUEST', message: 'Invalid page' }),
				)
			},
		)
	})

	describe('queryEnum', () => {
		it('returns the fallback when the parameter is missing', () => {
			const url = new URL('https://example.test/?q=hello')

			expect(queryEnum(url, 'sort', ['new', 'old'], 'new')).toBe('new')
		})

		it('returns a listed value', () => {
			const url = new URL('https://example.test/?sort=old')

			expect(queryEnum(url, 'sort', ['new', 'old'], 'new')).toBe('old')
		})

		it('rejects a value that is not listed', () => {
			const url = new URL('https://example.test/?sort=bad')

			expect(() => queryEnum(url, 'sort', ['new', 'old'], 'new')).toThrow(
				expect.objectContaining({ status: 400, code: 'BAD_REQUEST', message: 'Invalid sort' }),
			)
		})
	})

	describe('videoIdParam', () => {
		it('returns a video id unchanged', () => {
			expect(videoIdParam('dQw4w9WgXcQ')).toBe('dQw4w9WgXcQ')
		})

		/* The last one has 11 characters but padding bits no video id can carry. */
		it.each([undefined, '', 'dQw4w9WgXc', 'dQw4w9WgXcQQ', 'dQw4w9WgX/Q', 'dQw4w9WgXcR'])(
			'answers 400 INVALID_VIDEO_ID for %p',
			(value) => {
				expect(() => videoIdParam(value)).toThrow(
					expect.objectContaining({
						status: 400,
						code: 'INVALID_VIDEO_ID',
						message: 'Invalid video id',
					}),
				)
			},
		)
	})

	describe('channelIdParam', () => {
		it('returns a channel id unchanged', () => {
			expect(channelIdParam('UCuAXFkgsw1L7xaCfnd5JJOw')).toBe('UCuAXFkgsw1L7xaCfnd5JJOw')
		})

		it.each([undefined, '', '@handle', 'UCuAXFkgsw1L7xaCfnd5JJO', 'UUuAXFkgsw1L7xaCfnd5JJOw'])(
			'answers 400 INVALID_CHANNEL_ID for %p',
			(value) => {
				expect(() => channelIdParam(value)).toThrow(
					expect.objectContaining({
						status: 400,
						code: 'INVALID_CHANNEL_ID',
						message: 'Invalid channel id',
					}),
				)
			},
		)
	})

	describe('playlistIdParam', () => {
		it.each([
			'WL',
			'LL',
			'HL',
			'WLk3v9x2m7q1',
			'PLrAXtmErZgOeiKm4sgNOknGvNjby9efdf',
			'UUuAXFkgsw1L7xaCfnd5JJOw',
		])('returns the alias or id %p unchanged', (value) => {
			expect(playlistIdParam(value)).toBe(value)
		})

		it.each([undefined, '', 'W', 'PL abc', 'PL/abc', 'x'.repeat(65)])(
			'answers 400 INVALID_PLAYLIST_ID for %p',
			(value) => {
				expect(() => playlistIdParam(value)).toThrow(
					expect.objectContaining({
						status: 400,
						code: 'INVALID_PLAYLIST_ID',
						message: 'Invalid playlist id',
					}),
				)
			},
		)
	})
})
