/* API tokens, the profile, preferences, avatar, account deletion and the instance document. */
import type { Step } from '../../lib/script'
import {
	API_TOKEN,
	API_TOKEN_ID,
	FRED,
	GRACE,
	HUGO,
	PASSWORD,
	REFRESH,
	bearer,
	bunReads,
	cookie,
	post,
	refreshing,
	signIn,
} from './common'
import { png, WIDE_PNG } from './png'

export const tokens: Step[] = [
	{
		name: 'GET /api/account/tokens as Dana',
		path: '/api/account/tokens',
		...bearer('dana_c2_access'),
	},
	{ name: 'GET /api/account/tokens as Alice', path: '/api/account/tokens' },
	{
		name: 'Bun Invidious feed with Dana’s API token',
		path: '/api/v1/auth/feed',
		as: 'anonymous',
		headers: { authorization: `Bearer ${API_TOKEN}` },
	},
	{
		name: 'DELETE Dana’s API token as Alice',
		method: 'DELETE',
		path: `/api/account/tokens/${API_TOKEN_ID}`,
	},
	{
		name: 'DELETE Dana’s API token',
		method: 'DELETE',
		path: `/api/account/tokens/${API_TOKEN_ID}`,
		...bearer('dana_c2_access'),
	},
	{
		name: 'DELETE Dana’s API token again',
		method: 'DELETE',
		path: `/api/account/tokens/${API_TOKEN_ID}`,
		...bearer('dana_c2_access'),
	},
	{
		name: 'Bun Invidious feed with the revoked API token',
		path: '/api/v1/auth/feed',
		as: 'anonymous',
		headers: { authorization: `Bearer ${API_TOKEN}` },
	},
	{
		name: 'GET /api/account/tokens after',
		path: '/api/account/tokens',
		...bearer('dana_c2_access'),
	},
	{
		name: 'GET /api/account/tokens with an API token',
		path: '/api/account/tokens',
		as: 'invidious',
	},
]

/** A profile change by Dana, unless `as` says who. */
function patchAccount(name: string, body: Partial<Step>, as = bearer('dana_c2_access')): Step {
	return { name: `PATCH account: ${name}`, method: 'PATCH', path: '/api/account', ...body, ...as }
}

export const profile: Step[] = [
	{ name: 'GET /api/account as Alice', path: '/api/account' },
	{ name: 'GET /api/account as Alice, bearer', path: '/api/account', bearer: true },
	{ name: 'GET /api/account anonymous', path: '/api/account', as: 'anonymous' },
	{ name: 'GET /api/account revoked', path: '/api/account', as: 'revoked' },
	{ name: 'GET /api/account garbage bearer', path: '/api/account', as: 'garbage' },
	{ name: 'GET /api/account Invidious token', path: '/api/account', as: 'invidious' },
	patchAccount('display name', { json: { displayName: '  Dana   Contract ', ignored: 1 } }),
	patchAccount('email', { json: { email: ' Dana@Example.COM ' } }),
	patchAccount('both cleared', { json: { displayName: '', email: null } }),
	patchAccount('email again', { json: { email: 'dana@example.com' } }),
	patchAccount('email taken', { json: { email: 'DANA@example.com' } }, bearer('carol_access')),
	patchAccount('not an email', { json: { email: 'dana at example' } }),
	patchAccount('nothing', { json: {} }),
	patchAccount('a number', { json: { displayName: 5 } }),
	patchAccount('too long', { json: { displayName: 'x'.repeat(201) } }),
	patchAccount('non-ASCII', { json: { displayName: 'Dänä' } }),
	patchAccount(
		'cross-site',
		{ json: { displayName: 'X' } },
		cookie('dana_c2_access', { origin: 'https://evil.example' }),
	),
	patchAccount('not JSON', { text: '{' }),
	{ name: 'GET /api/account as Dana', path: '/api/account', ...bearer('dana_c2_access') },
]

/** Bun's `POST /player/diagnostics`, which refuses a user whose `playbackDiagnostics` is off. */
function diagnostics(when: string): Step {
	return {
		name: `Bun diagnostics ${when}`,
		method: 'POST',
		path: '/player/diagnostics',
		json: { events: 'none' },
		...cookie('grace_access'),
	}
}

/** A preferences change by Grace with her cookie, unless `as` says who. */
function patchPreferences(name: string, body: Partial<Step>, as = cookie('grace_access')): Step {
	return {
		name: `PATCH preferences: ${name}`,
		method: 'PATCH',
		path: '/api/account/preferences',
		...body,
		...as,
	}
}

export const preferences: Step[] = [
	signIn('grace', GRACE),
	// Bun caches Grace, whose playback diagnostics are off
	diagnostics('before they are turned on'),
	patchPreferences('scheme and volume', {
		json: { colorScheme: 'dark', volume: 40, ignored: true },
	}),
	patchPreferences(
		'scheme with a bearer',
		{ json: { colorScheme: 'light' } },
		bearer('grace_access'),
	),
	patchPreferences('the same scheme', { json: { colorScheme: 'light' } }),
	patchPreferences('quality and speed', {
		json: { quality: '1080p', speed: 1.5, minimumQuality: '360p' },
	}),
	patchPreferences('sponsorblock', {
		json: {
			sponsorblock: false,
			sponsorblock_sponsor_segment: true,
			sponsorblock_filler_button: true,
		},
	}),
	patchPreferences('captions', { json: { captions: ['en', 'de'] } }),
	patchPreferences('feed pools', {
		json: { recommendLive: true, hideAiChannels: false, hideWatched: true },
	}),
	patchPreferences('a bad volume', { json: { volume: 500 } }),
	patchPreferences('a bad scheme', { json: { colorScheme: 'blue' } }),
	patchPreferences('nothing known', { json: { style: 'flat' } }),
	patchPreferences('nothing', { json: {} }),
	patchPreferences('an array', { json: [1] }),
	patchPreferences('not JSON', { text: 'nope' }),
	patchPreferences('no Origin', { json: { volume: 10 } }, cookie('grace_access', { origin: null })),
	patchPreferences(
		'cross-site',
		{ json: { volume: 10 } },
		cookie('grace_access', { origin: 'https://evil.example' }),
	),
	patchPreferences('anonymous', { json: { volume: 10 } }, { as: 'anonymous' }),
	patchPreferences('onboarded', { json: { onboarded: true } }),
	patchPreferences('diagnostics on', { json: { playbackDiagnostics: true } }),
	// Bun's cached Grace was dropped: the batch is read (and refused for its shape), not the preference
	diagnostics('after they were turned on'),
	{ name: 'GET /api/account as Grace', path: '/api/account', ...cookie('grace_access') },
]

function putAvatar(name: string, extra: Partial<Step>): Step {
	return {
		name: `PUT avatar: ${name}`,
		method: 'PUT',
		path: '/api/account/avatar',
		...cookie('grace_access'),
		...extra,
	}
}

export const avatar: Step[] = [
	{ name: 'GET /api/account/avatar, none', path: '/api/account/avatar', ...cookie('grace_access') },
	putAvatar('a wide PNG', {
		text: WIDE_PNG,
		headers: { cookie: 'at={{grace_access}}', 'content-type': 'image/png' },
	}),
	{ name: 'GET /api/account/avatar', path: '/api/account/avatar', ...cookie('grace_access') },
	{
		name: 'GET /api/account as Grace with an avatar',
		path: '/api/account',
		...cookie('grace_access'),
	},
	putAvatar('a square PNG, no type', { text: png(300, 300) }),
	putAvatar('text', { text: 'not an image at all' }),
	putAvatar('a truncated PNG', { text: WIDE_PNG.subarray(0, 40) }),
	putAvatar('nothing', { text: '' }),
	putAvatar('a bad source', { path: '/api/account/avatar?source=elsewhere', text: WIDE_PNG }),
	putAvatar('cross-site', {
		text: WIDE_PNG,
		headers: { cookie: 'at={{grace_access}}', origin: 'https://evil.example' },
	}),
	putAvatar('anonymous', { as: 'anonymous', headers: {}, text: WIDE_PNG }),
	// A Gravatar import is Bun's; its upstream is refused in a contract run
	putAvatar('Gravatar', {
		json: { email: 'grace@example.com' },
		headers: { cookie: 'at={{grace_access}}' },
	}),
	{
		name: 'DELETE avatar',
		method: 'DELETE',
		path: '/api/account/avatar',
		...cookie('grace_access'),
	},
	{
		name: 'DELETE avatar again',
		method: 'DELETE',
		path: '/api/account/avatar',
		...cookie('grace_access'),
	},
	{ name: 'GET /api/account/avatar after', path: '/api/account/avatar', ...cookie('grace_access') },
]

/** An account deletion; `body` holds who sends it and what. */
function deleteAccount(name: string, body: Partial<Step>): Step {
	return { name: `DELETE account: ${name}`, method: 'DELETE', path: '/api/account', ...body }
}

/** A deletion's body: the username and password typed again. */
function confirming(username: string, password = PASSWORD): Partial<Step> {
	return { json: { username, password } }
}

export const deletion: Step[] = [
	signIn('hugo', HUGO),
	signIn('hugo_b', HUGO, { client: 'tvos' }),
	deleteAccount('no body', bearer('hugo_access')),
	deleteAccount('wrong password', { ...confirming(HUGO, 'nope'), ...bearer('hugo_access') }),
	deleteAccount('another username', { ...confirming(FRED), ...bearer('hugo_access') }),
	deleteAccount('last admin', { ...confirming('perf_user_2'), as: 'admin' }),
	deleteAccount('cross-site', {
		...confirming(HUGO),
		...cookie('hugo_access', { origin: 'https://evil.example' }),
	}),
	deleteAccount('Hugo, the name in capitals', {
		...confirming(HUGO.toUpperCase()),
		...cookie('hugo_access'),
	}),
	deleteAccount('Hugo', { ...confirming(HUGO), ...cookie('hugo_access') }),
	bunReads('hugo_b_access', 'Hugo B, deleted'),
	{ name: 'GET /api/account as deleted Hugo', path: '/api/account', ...bearer('hugo_access') },
	post('refresh: deleted Hugo', REFRESH, refreshing('hugo_b_refresh')),
]

export const instance: Step[] = [
	{ name: 'GET /api/instance anonymous', path: '/api/instance', as: 'anonymous' },
	{ name: 'GET /api/instance as Alice', path: '/api/instance' },
	{ name: 'HEAD /api/instance', method: 'HEAD', path: '/api/instance', as: 'anonymous' },
	{ name: 'POST /api/instance', method: 'POST', path: '/api/instance', as: 'anonymous' },
]
