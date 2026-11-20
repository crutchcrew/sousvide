import { describe, expect, it } from 'bun:test'

import { UPSTREAM } from '../upstream'
import { assertContract } from './assert'
import { statsContract } from './stats'

const stats = {
	version: '2.0',
	software: { name: 'invidious', version: UPSTREAM.version, branch: 'sousvide' },
	openRegistrations: false,
}

describe('stats', () => {
	it.each([false, true])('accepts registration state %s', (openRegistrations) => {
		expect(() => {
			assertContract(statsContract, { ...stats, openRegistrations })
		}).not.toThrow()
	})

	it.each([
		{ ...stats, usage: {} },
		{ ...stats, software: { ...stats.software, extra: 'unexpected' } },
		{ ...stats, software: { ...stats.software, name: 'sousvide' } },
		{ ...stats, version: '1.0' },
		{ ...stats, openRegistrations: 'false' },
		{ version: '2.0', software: stats.software },
	])('rejects incompatible stats %#', (value) => {
		expect(() => {
			assertContract(statsContract, value)
		}).toThrow()
	})

	it('contract failures use the shared validation message', () => {
		expect(() => {
			assertContract(statsContract, { ...stats, software: { ...stats.software, version: 123 } })
		}).toThrow('Invalid input: expected string, received number')
	})
})
