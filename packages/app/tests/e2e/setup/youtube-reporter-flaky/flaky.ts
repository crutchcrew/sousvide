import { expect, test } from '@playwright/test'

test.describe('Flaky run', () => {
	test('passes at once', () => {
		expect(test.info().retry).toBe(0)
	})

	test('passes on a retry', () => {
		expect(test.info().retry).toBe(1)
	})
})
