import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test'

import { Window } from 'happy-dom'

import { DEFAULT_CAPTION_STYLE } from './captions'
import { readCaptionStyle, writeCaptionStyle } from './storage'

const KEY = 'youtube_player_caption_style'

describe('caption style storage', () => {
	beforeAll(() => {
		globalThis.localStorage = new Window({ url: 'http://localhost' }).localStorage
	})

	beforeEach(() => {
		localStorage.clear()
	})

	afterAll(() => {
		Reflect.deleteProperty(globalThis, 'localStorage')
	})

	it('round-trips a written style', () => {
		writeCaptionStyle({ size: 200, color: 'cyan', background: 0 })

		expect(readCaptionStyle()).toEqual({ size: 200, color: 'cyan', background: 0 })
	})

	it('returns the default style when nothing is stored', () => {
		expect(readCaptionStyle()).toEqual(DEFAULT_CAPTION_STYLE)
	})

	it.each(['null', '[]', '{', '"big"', '{}', '{"size":"200","color":"red","background":-25}'])(
		'returns the default style for invalid %s',
		(raw) => {
			localStorage.setItem(KEY, raw)

			expect(readCaptionStyle()).toEqual(DEFAULT_CAPTION_STYLE)
		},
	)

	it('replaces only the bad values', () => {
		localStorage.setItem(KEY, '{"size":1000,"color":"yellow","background":0}')

		expect(readCaptionStyle()).toEqual({ ...DEFAULT_CAPTION_STYLE, color: 'yellow', background: 0 })
	})
})
