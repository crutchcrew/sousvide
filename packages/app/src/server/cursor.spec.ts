import { describe, expect, it } from 'bun:test'

import { type } from 'arktype'

import { cursorKind, decodeCursor, encodeCursor, isServerCursor } from './cursor'

/** A cursor-shaped value carrying `envelope`, for the shapes `encodeCursor` cannot produce. */
function forged(envelope: string): string {
	return `sv1.${new TextEncoder().encode(envelope).toBase64({ alphabet: 'base64url', omitPadding: true })}`
}

describe('cursor', () => {
	const searchCursor = cursorKind('search', type({ page: 'number.integer >= 1' }))
	const historyCursor = cursorKind('history', type({ page: 'number.integer >= 1' }))

	const keysetCursor = cursorKind(
		'keyset',
		type({ publishedAt: 'number.integer >= 0', id: 'string > 0' }),
	)

	const invalidCursor = { status: 400, code: 'INVALID_CURSOR', message: 'Invalid cursor' }

	describe('encodeCursor', () => {
		it('makes an opaque URL-safe string with the server prefix', () => {
			const cursor = encodeCursor(keysetCursor, { publishedAt: 1_700_000_000_000, id: '>>??~~' })

			expect(cursor).toMatch(/^sv1\.[\w-]+$/u)
		})

		it('gives the same payload a different cursor for each kind', () => {
			expect(encodeCursor(searchCursor, { page: 2 })).not.toBe(
				encodeCursor(historyCursor, { page: 2 }),
			)
		})
	})

	describe('decodeCursor', () => {
		it('returns a page number as it was encoded', () => {
			expect(decodeCursor(searchCursor, encodeCursor(searchCursor, { page: 3 }))).toEqual({
				page: 3,
			})
		})

		it('returns a keyset as it was encoded', () => {
			const keyset = { publishedAt: 1_700_000_000_000, id: 'dQw4w9WgXcQ' }

			expect(decodeCursor(keysetCursor, encodeCursor(keysetCursor, keyset))).toEqual(keyset)
		})

		it('returns a YouTube continuation with any characters as it was encoded', () => {
			const continuationCursor = cursorKind('continuation', type({ token: 'string' }))
			const token = '4qmFsgKrCBIYVUN+/=%3D "quoted" é 日本'

			expect(decodeCursor(continuationCursor, encodeCursor(continuationCursor, { token }))).toEqual(
				{ token },
			)
		})

		it('answers 400 INVALID_CURSOR for a cursor of another kind with the same payload shape', () => {
			const cursor = encodeCursor(searchCursor, { page: 2 })

			expect(() => decodeCursor(historyCursor, cursor)).toThrow(
				expect.objectContaining(invalidCursor),
			)
		})

		it('answers 400 INVALID_CURSOR for a payload the schema refuses', () => {
			const cursor = encodeCursor(searchCursor, { page: 0 })

			expect(() => decodeCursor(searchCursor, cursor)).toThrow(
				expect.objectContaining(invalidCursor),
			)
		})

		it.each([
			{ name: 'an empty string', value: '' },
			{ name: 'text without the prefix', value: 'not a cursor' },
			{ name: 'a raw YouTube token', value: '4qmFsgKrCBIYVUN' },
			{
				name: 'the bare payload without the prefix',
				value: 'eyJrIjoic2VhcmNoIiwicCI6eyJwYWdlIjoyfX0',
			},
			{ name: 'the prefix alone', value: 'sv1.' },
			{ name: 'characters outside base64url', value: 'sv1.!!!' },
			{ name: 'bytes that are not UTF-8 JSON', value: 'sv1._w' },
			{ name: 'JSON that is not an object', value: forged('"search"') },
			{ name: 'JSON null', value: forged('null') },
			{ name: 'an array', value: forged('["search",{"page":2}]') },
			{ name: 'an empty object', value: forged('{}') },
			{ name: 'a payload without a kind', value: forged('{"p":{"page":2}}') },
			{ name: 'a kind that is not a string', value: forged('{"k":1,"p":{"page":2}}') },
			{ name: 'a kind without a payload', value: forged('{"k":"search"}') },
			{ name: 'the kind in another case', value: forged('{"k":"Search","p":{"page":2}}') },
			{ name: 'a payload of the wrong type', value: forged('{"k":"search","p":{"page":"2"}}') },
			{ name: 'a truncated cursor', value: encodeCursor(searchCursor, { page: 2 }).slice(0, -3) },
		])('answers 400 INVALID_CURSOR for $name', ({ value }) => {
			expect(() => decodeCursor(searchCursor, value)).toThrow(
				expect.objectContaining(invalidCursor),
			)
		})
	})

	describe('isServerCursor', () => {
		it('recognises a cursor this server made', () => {
			expect(isServerCursor(encodeCursor(searchCursor, { page: 2 }))).toBe(true)
		})

		it('leaves a raw YouTube token alone', () => {
			expect(isServerCursor('4qmFsgKrCBIYVUN')).toBe(false)
		})
	})
})
