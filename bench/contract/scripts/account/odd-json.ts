/*
 * `api:account` bodies `JSON.parse` takes and a strict JSON reader refuses (../odd-json.ts): lone
 * surrogates in names and in preferences the route stores as JSON text, numbers past `f64` and
 * nesting deeper than 128 levels.
 */
import type { Step } from '../../lib/script'
import { HIGH, LOW, lone, nested, raw } from '../odd-json'
import { bearer, cookie, DANA, PASSWORD, post, REFRESH, REGISTER, SIGN_IN } from './common'

function patchAccount(name: string, text: string): Step {
	return {
		name: `PATCH account odd JSON: ${name}`,
		method: 'PATCH',
		path: '/api/account',
		text,
		...bearer('dana_c2_access'),
	}
}

function patchPreferences(name: string, text: string): Step {
	return {
		name: `PATCH preferences odd JSON: ${name}`,
		method: 'PATCH',
		path: '/api/account/preferences',
		text,
		...cookie('grace_access'),
	}
}

export const oddProfile: Step[] = [
	patchAccount('a lone surrogate display name', raw({}, { displayName: lone('Dana') })),
	{
		name: 'GET /api/account after a lone surrogate',
		path: '/api/account',
		...bearer('dana_c2_access'),
	},
	patchAccount('a lone surrogate email', raw({}, { email: lone('dana', LOW) })),
	patchAccount('an infinite display name', raw({}, { displayName: '1e400' })),
	patchAccount('an infinity elsewhere', raw({ displayName: 'Dana Odd' }, { n: '-1e400' })),
	patchAccount('deep nesting elsewhere', raw({ displayName: 'Dana Deep' }, { deep: nested(300) })),
	patchAccount('a deeply nested root', nested(900)),
	{ name: 'GET /api/account after odd JSON', path: '/api/account', ...bearer('dana_c2_access') },
]

export const oddPreferences: Step[] = [
	patchPreferences('a lone surrogate scheme', raw({}, { colorScheme: lone('dark') })),
	patchPreferences(
		'lone surrogate captions',
		raw({}, { captions: `["en",${lone('d', LOW)},"${HIGH}"]` }),
	),
	patchPreferences('an infinite volume', raw({}, { volume: '1e400' })),
	patchPreferences('an infinite speed', raw({}, { speed: '-1e400' })),
	patchPreferences('an infinity elsewhere', raw({ volume: 35 }, { n: '1e400' })),
	patchPreferences('deep nesting elsewhere', raw({ volume: 36 }, { deep: nested(300) })),
	patchPreferences('deep captions', raw({}, { captions: nested(300) })),
	patchPreferences('a lone surrogate key', raw({ volume: 37 }, { [`v${HIGH}`]: '1' })),
	{
		name: 'GET /api/account after odd preferences',
		path: '/api/account',
		...cookie('grace_access'),
	},
]

export const oddRegistration: Step[] = [
	post('register odd JSON: a lone surrogate name', REGISTER, {
		text: raw({ password: 'a long enough passphrase', client: 'ios' }, { username: lone('odd') }),
	}),
	post('register odd JSON: an infinity elsewhere', REGISTER, {
		text: raw(
			{ username: 'contract_odd', password: 'a long enough passphrase', client: 'ios' },
			{ n: '1e400' },
		),
	}),
	post('register odd JSON: deep nesting', REGISTER, {
		text: raw(
			{ username: 'contract_odd', password: 'a long enough passphrase', client: 'ios' },
			{ deep: nested(300) },
		),
	}),
]

export const oddSignIns: Step[] = [
	post('sign in odd JSON: a lone surrogate name', SIGN_IN, {
		text: raw({ password: PASSWORD, client: 'ios' }, { username: lone('perf_user_') }),
	}),
	post('sign in odd JSON: a lone surrogate password', SIGN_IN, {
		text: raw({ username: DANA.username, client: 'ios' }, { password: lone('perf-password-123') }),
	}),
	post('sign in odd JSON: an infinite client', SIGN_IN, {
		text: raw({ username: DANA.username, password: PASSWORD }, { client: '1e400' }),
	}),
	post('sign in odd JSON: deep nesting', SIGN_IN, {
		text: raw(
			{ username: 'nobody_at_all', password: PASSWORD, client: 'ios' },
			{ deep: nested(300) },
		),
	}),
	post('refresh odd JSON: a lone surrogate token', REFRESH, {
		text: raw({}, { refreshToken: lone('x') }),
	}),
	post('refresh odd JSON: an infinite token', REFRESH, {
		text: raw({}, { refreshToken: '1e400' }),
	}),
	post('refresh odd JSON: deep nesting', REFRESH, {
		text: raw({ refreshToken: 'x' }, { deep: nested(300) }),
	}),
]
