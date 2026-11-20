import { describe, expect, it } from 'bun:test'

import { isValidEmail, normalizeEmail } from './email'

describe('optional email policy', () => {
	it('trims, lowercases the whole address, preserves dots and plus tags, and clears blanks', () => {
		expect(normalizeEmail(' \tFirst.Last+TAG@Example.COM\n')).toBe('first.last+tag@example.com')
		expect(normalizeEmail(' \t\n')).toBeNull()
		expect(normalizeEmail('')).toBeNull()
		expect(isValidEmail(null)).toBe(true)
	})

	it.each([
		'a@localhost',
		'.a..b.@example.com',
		"a!#$%&'*+/=?^_`{|}~-@example.com",
		'a@xn--bcher-kva.example',
	])('accepts WHATWG grammar: %s', (email) => {
		expect(isValidEmail(email)).toBe(true)
	})

	it.each([
		'',
		'no-at',
		'@example.com',
		'a@',
		'a b@example.com',
		'a@-example.com',
		'a@example-.com',
		'a@example..com',
		'a@example.com.',
		'"a"@example.com',
		'a@éxample.com',
		'a@example.com\nb@example.com',
		`a@${'x'.repeat(64)}`,
	])('rejects invalid grammar: %s', (email) => {
		expect(isValidEmail(email)).toBe(false)
	})

	it('enforces the 64-character local and 254-character total limits inclusively', () => {
		expect(isValidEmail(`${'a'.repeat(64)}@example.com`)).toBe(true)
		expect(isValidEmail(`${'a'.repeat(65)}@example.com`)).toBe(false)
		const domain = `${'a'.repeat(63)}.${'b'.repeat(63)}.${'c'.repeat(61)}`
		expect(isValidEmail(`${'a'.repeat(64)}@${domain}`)).toBe(true)
		expect(isValidEmail(`${'a'.repeat(64)}@${domain}c`)).toBe(false)
	})
})
