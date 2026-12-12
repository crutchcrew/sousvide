/* Registration, app sign-ins, refresh rotation, session deletion and the password change. */
import type { Step } from '../../lib/script'
import {
	ACCESS_TOKEN,
	DANA,
	FRED,
	IVY,
	NEW_PASSWORD,
	PASSWORD,
	REFRESH,
	REGISTER,
	SIGN_IN,
	USER_ID,
	appSession,
	bearer,
	bunReads,
	cookie,
	field,
	post,
	refreshing,
	registering,
	rotated,
	signIn,
	signingIn,
} from './common'

export const registration: Step[] = [
	post('register: not JSON', REGISTER, { text: '{"user' }),
	post('register: no client', REGISTER, { json: { username: 'carol_x', password: 'x' } }),
	post('register: a web client', REGISTER, registering('carol_x', { client: 'web' })),
	// The register bucket (3 an hour per address) is spent from here on
	post('register: short password', REGISTER, registering('contract_carol', { password: 'short' })),
	post('register: created', REGISTER, {
		...registering('Contract_Carol', {
			client: 'tvos',
			displayName: '  Carol  ',
			deviceName: 'Living room',
			appVersion: '2.0.0',
			ignored: true,
		}),
		headers: { 'user-agent': 'SousVide-tvOS/2.0.0 CFNetwork/1568.100.1 Darwin/24.0.0' },
		capture: { ...appSession('carol'), carol_id: field(USER_ID) },
	}),
	post('register: name taken', REGISTER, registering('contract_carol')),
	post('register: limited', REGISTER, registering('contract_dave')),
	// A registration with an email imports a Gravatar: Bun's. Limited here as well.
	post(
		'register: with an email, limited',
		REGISTER,
		registering('contract_erin', { email: 'erin@example.com' }),
	),
	{ name: 'GET /api/account as Carol', path: '/api/account', ...bearer('carol_access') },
	{
		name: 'GET /api/auth/sessions as Carol',
		path: '/api/auth/sessions',
		...bearer('carol_access'),
	},
]

export const signIns: Step[] = [
	post('sign in: not JSON', SIGN_IN, { text: 'nope' }),
	post('sign in: no password', SIGN_IN, { json: { username: DANA.username, client: 'ios' } }),
	post('sign in: a web client', SIGN_IN, signingIn(DANA.username, { client: 'web' })),
	post('sign in: unknown user', SIGN_IN, signingIn('nobody_at_all')),
	post('sign in: non-ASCII name', SIGN_IN, signingIn('zoë')),
	post('sign in: wrong password until limited', SIGN_IN, {
		...signingIn(FRED, { password: 'not the password' }),
		repeat: 6,
	}),
	signIn('dana_a', DANA.username),
	signIn('dana_b', ` ${DANA.username.toUpperCase()} `, { client: 'tvos' }),
	signIn('dana_c', DANA.username),
	{
		name: 'GET /api/auth/sessions as Dana',
		path: '/api/auth/sessions',
		...bearer('dana_a_access'),
	},
	{
		name: 'GET /api/auth/sessions as Dana, cookie',
		path: '/api/auth/sessions',
		...cookie('dana_b_access'),
	},
]

export const refresh: Step[] = [
	post('refresh: not JSON', REFRESH, { text: 'x' }),
	post('refresh: no token', REFRESH, { json: {} }),
	post('refresh: unknown token', REFRESH, { json: { refreshToken: 'not-a-refresh-token' } }),
	post('refresh: Dana A', REFRESH, {
		...refreshing('dana_a_refresh'),
		capture: rotated('dana_a2'),
	}),
	// Replayed within the grace period: the same successor, a new access token
	post('refresh: Dana A replayed in grace', REFRESH, {
		...refreshing('dana_a_refresh'),
		capture: { dana_a2b_access: field(ACCESS_TOKEN) },
	}),
	post('refresh: Dana A2', REFRESH, {
		...refreshing('dana_a2_refresh'),
		capture: rotated('dana_a3'),
	}),
	// Two rotations back, still within the grace period: answered with the current successor
	post('refresh: Dana A, two rotations back', REFRESH, refreshing('dana_a_refresh')),
	post('refresh: Dana A3', REFRESH, refreshing('dana_a3_refresh')),
	bunReads('dana_a3_access', 'Dana A3'),
	post('refresh: Dana C', REFRESH, {
		...refreshing('dana_c_refresh'),
		capture: rotated('dana_c2'),
	}),
]

export const sessions: Step[] = [
	bunReads('dana_b_access', 'Dana B'),
	{
		name: 'DELETE Dana B’s session',
		method: 'DELETE',
		path: '/api/auth/sessions/{{dana_b_sid}}',
		...bearer('dana_c2_access'),
	},
	{
		name: 'DELETE Dana B’s session again',
		method: 'DELETE',
		path: '/api/auth/sessions/{{dana_b_sid}}',
		...bearer('dana_c2_access'),
	},
	{
		name: 'DELETE Dana’s session as Carol',
		method: 'DELETE',
		path: '/api/auth/sessions/{{dana_c_sid}}',
		...bearer('carol_access'),
	},
	{
		name: 'DELETE an unknown session',
		method: 'DELETE',
		path: '/api/auth/sessions/nope',
		...bearer('dana_c2_access'),
	},
	{
		name: 'DELETE a session cross-site',
		method: 'DELETE',
		path: '/api/auth/sessions/{{dana_c_sid}}',
		...cookie('dana_c2_access', { origin: 'https://evil.example' }),
	},
	bunReads('dana_b_access', 'Dana B after its session was deleted'),
	bunReads('dana_c2_access', 'Dana C'),
	{
		name: 'GET /api/auth/sessions after the deletions',
		path: '/api/auth/sessions',
		...bearer('dana_c2_access'),
	},
]

/** A password change; `body` holds who sends it and what. */
function putPassword(name: string, body: Partial<Step>): Step {
	return { name: `PUT password: ${name}`, method: 'PUT', path: '/api/account/password', ...body }
}

/** Each check of the current password spends a sign-in try: Dana's policy failures, then Ivy's change. */
export const passwordChange: Step[] = [
	putPassword('too short', {
		json: { currentPassword: PASSWORD, newPassword: 'short' },
		...bearer('dana_c2_access'),
	}),
	putPassword('the username', {
		json: { currentPassword: PASSWORD, newPassword: DANA.username.toUpperCase() },
		...bearer('dana_c2_access'),
	}),
	putPassword('empty current', {
		json: { currentPassword: '', newPassword: NEW_PASSWORD },
		...bearer('dana_c2_access'),
	}),
	putPassword('no Origin, cookie', {
		json: { currentPassword: PASSWORD, newPassword: NEW_PASSWORD },
		...cookie('dana_c2_access', { origin: null }),
	}),
	signIn('ivy_a', IVY),
	signIn('ivy_b', IVY),
	putPassword('wrong current', {
		json: { currentPassword: 'not it', newPassword: NEW_PASSWORD },
		...bearer('ivy_a_access'),
	}),
	putPassword('Ivy', {
		json: { currentPassword: PASSWORD, newPassword: NEW_PASSWORD },
		...bearer('ivy_a_access'),
	}),
	bunReads('ivy_b_access', 'Ivy B, signed out by the password change'),
	bunReads('ivy_a_access', 'Ivy A, the caller'),
	signIn('ivy_c', IVY, { password: NEW_PASSWORD }),
	post('refresh: Ivy B after the password change', REFRESH, refreshing('ivy_b_refresh')),
]
