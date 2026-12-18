import { describe, expect, it } from 'bun:test'

import { Logger, LogLevel } from 'googlevideo/utils'

import { setupEngineTests } from './engine-test-harness'

describe('player engine logging', () => {
	setupEngineTests()

	it('keeps googlevideo to errors once the engine loads', () => {
		expect(Logger.getInstance().getLogLevels()).toEqual(new Set([LogLevel.ERROR]))
	})
})
