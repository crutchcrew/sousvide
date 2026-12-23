import { describe, expect, it, mock } from 'bun:test'

import { userFactory } from '#tests/factories/user'

import {
	consentParameters,
	prepareConsent,
	scopeLabel,
	tokenDestination,
	tokenLifetime,
} from './consent'

const EVERYTHING = 'your subscriptions, playlists and watch history'

const EXPORT =
	'download a copy of your library, which can include your subscriptions, playlists, likes and dislikes, watch history, and hidden channels and videos'

describe('consent', () => {
	it.each([
		[':*', `Full access: read and change ${EVERYTHING}`],
		['GET:*', `GET on everything: ${EVERYTHING}`],
		['GET;POST:*', `GET;POST on everything: ${EVERYTHING}`],
		['GET:export/sousvide', `GET:export/sousvide: ${EXPORT}`],
		[':export/*', `:export/*: ${EXPORT}`],
		['GET:e*', 'GET:e*'],
		['GET:export*', 'GET:export*'],
		['POST:export/*', 'POST:export/*'],
		[':feed', ':feed'],
		['GET:subscriptions*', 'GET:subscriptions*'],
	])('words the scope %s as %j', (scope, label) => {
		expect(scopeLabel(scope)).toBe(label)
	})

	it('asks for full access when a request names no scopes, and says where the token goes', () => {
		const { scopes, callback, expiresAt } = consentParameters(
			new URL('https://local.test/authorize_token?callback_url=https://other.example/x?y=1'),
		)

		expect({
			scopes: scopes.map((scope) => scopeLabel(scope)),
			destination: tokenDestination(callback),
			expiresAt,
		}).toEqual({
			scopes: [`Full access: read and change ${EVERYTHING}`],
			destination: 'https://other.example',
			expiresAt: null,
		})
	})

	it.each([
		[
			null,
			'The token has no end date. It stops working after 180 days without use, or when you remove the app under Account, Security.',
		],
		[
			new Date(Date.UTC(2026, 10, 19, 23, 35)),
			'The token works until November 19, 2026 at 11:35 PM UTC at the latest. It stops sooner after 180 days without use, or when you remove the app under Account, Security.',
		],
	])('says when a token that expires at %j stops working', (expiresAt, text) => {
		expect(tokenLifetime(expiresAt)).toBe(text)
	})

	it.each([
		['clipious://authorize', 'clipious://authorize'],
		['materialious:token', 'materialious:'],
		['http://localhost:1234/cb', 'http://localhost:1234'],
		[null, null],
	])('names the destination of %j as %j', (callback, destination) => {
		expect(tokenDestination(callback === null ? null : new URL(callback))).toBe(destination)
	})

	it('consent GET never issues a token; native or cross-site POSTs remain forbidden', () => {
		const user = userFactory.build()
		const issue = mock(() => ({ id: 'token', token: 'svt_once' }))
		const url = 'https://local.test/authorize_token?scopes=:feed'

		expect(prepareConsent(new Request(url), user, issue)).toMatchObject({
			token: null,
			parameters: { scopes: [':feed'] },
		})
		const native = prepareConsent(new Request(url, { method: 'POST' }), user, issue)

		const crossSite = prepareConsent(
			new Request(url, { method: 'POST', headers: { Origin: 'https://evil.test' } }),
			user,
			issue,
		)

		expect([
			native instanceof Response && native.status,
			crossSite instanceof Response && crossSite.status,
		]).toEqual([403, 403])
		expect(issue).not.toHaveBeenCalled()
	})

	it('consent POST appends callback query only after a same-origin approval', () => {
		const user = userFactory.build({ username: 'alice' })
		const issue = mock(() => ({ id: 'token', token: 'svt_once' }))

		const response = prepareConsent(
			new Request(
				'https://local.test/authorize_token?scopes=:feed&callback_url=https%3A%2F%2Fapp.test%2Fcb%3Fx%3D1',
				{ method: 'POST', headers: { Origin: 'https://local.test' } },
			),
			user,
			issue,
		)

		expect(
			response instanceof Response && [
				response.status,
				response.headers.get('Location'),
				response.headers.get('Cache-Control'),
			],
		).toEqual([303, 'https://app.test/cb?x=1&token=svt_once&username=alice', 'no-store'])
		expect(issue).toHaveBeenCalledTimes(1)
	})
})
