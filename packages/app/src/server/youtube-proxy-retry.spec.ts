import { afterEach, describe, expect, it, mock, spyOn } from 'bun:test'

import { Utils } from 'youtubei.js'

import { rotateProxy, sorryError } from '#tests/helpers/proxy-rotation'

import { YoutubeBlockedError } from './youtube'
import { retryOnNewAddress, retrySearchOnNewAddress } from './youtube-proxy-retry'
import * as rotation from './youtube-proxy-rotation'

const BOT_CHECK = 'Sign in to confirm you’re not a bot'

describe('retry on a new proxy address', () => {
	afterEach(() => {
		spyOn(rotation, 'requestProxyRotation').mockRestore()
	})

	it('runs the request once more after a bot check that a rotation answered', async () => {
		const request = spyOn(rotation, 'requestProxyRotation').mockResolvedValue(true)

		const attempt = mock(async () => 'played')
		attempt.mockRejectedValueOnce(new YoutubeBlockedError(BOT_CHECK))

		expect(await retryOnNewAddress('playback', attempt)).toBe('played')
		expect(attempt).toHaveBeenCalledTimes(2)
		expect(request).toHaveBeenCalledTimes(1)
		expect(request).toHaveBeenCalledWith(`playback: ${BOT_CHECK}`)
	})

	it('runs a search once more after Google refused the address, on the rotation searches get', async () => {
		const request = spyOn(rotation, 'requestProxyRotation').mockResolvedValue(true)

		const attempt = mock(async () => 'results')
		attempt.mockRejectedValueOnce(sorryError())

		expect(await retrySearchOnNewAddress(attempt)).toBe('results')
		expect(attempt).toHaveBeenCalledTimes(2)
		expect(request).toHaveBeenCalledTimes(1)
		expect(request).toHaveBeenCalledWith(expect.stringMatching(/^search: /u), { forSearch: true })
	})

	it('retries only once, then reports the bot check', async () => {
		const request = spyOn(rotation, 'requestProxyRotation').mockResolvedValue(true)

		const attempt = mock(async () => {
			throw new YoutubeBlockedError(BOT_CHECK)
		})

		expect(await retryOnNewAddress('playback', attempt).catch((error) => error)).toBeInstanceOf(
			YoutubeBlockedError,
		)
		expect(attempt).toHaveBeenCalledTimes(2)
		expect(request).toHaveBeenCalledTimes(1)
	})

	it('retries without another rotation when one ran since the request began', async () => {
		const request = spyOn(rotation, 'requestProxyRotation')

		const attempt = mock(async () => 'played')
		attempt.mockImplementationOnce(async () => {
			await rotateProxy()

			throw new YoutubeBlockedError(BOT_CHECK)
		})

		expect(await retryOnNewAddress('playback', attempt)).toBe('played')
		expect(attempt).toHaveBeenCalledTimes(2)
		expect(request).not.toHaveBeenCalled()
	})

	it('does not retry when the rotation did not happen', async () => {
		spyOn(rotation, 'requestProxyRotation').mockResolvedValue(false)

		const attempt = mock(async () => {
			throw new YoutubeBlockedError(BOT_CHECK)
		})

		expect(await retryOnNewAddress('metadata', attempt).catch((error) => error)).toBeInstanceOf(
			YoutubeBlockedError,
		)
		expect(attempt).toHaveBeenCalledTimes(1)
	})

	it('leaves the proxy alone for a search 403 without the Sorry page', async () => {
		const request = spyOn(rotation, 'requestProxyRotation').mockResolvedValue(true)
		const failure = new Utils.InnertubeError('status code 403', '{"error":{}}')

		const attempt = mock(async () => {
			throw failure
		})

		expect(await retrySearchOnNewAddress(attempt).catch((error) => error)).toBe(failure)
		expect(request).not.toHaveBeenCalled()
	})

	it.each([
		['a private video', new YoutubeBlockedError('This video is private', false)],
		['an age gate', new YoutubeBlockedError('Sign in to confirm your age', false)],
		['the page that refuses a search', sorryError()],
		['any other failure', new Error('Connection reset')],
	])('leaves the proxy alone for %s', async (_name, failure) => {
		const request = spyOn(rotation, 'requestProxyRotation').mockResolvedValue(true)

		const attempt = mock(async () => {
			throw failure
		})

		expect(await retryOnNewAddress('metadata', attempt).catch((error) => error)).toBe(failure)
		expect(attempt).toHaveBeenCalledTimes(1)
		expect(request).not.toHaveBeenCalled()
	})
})
