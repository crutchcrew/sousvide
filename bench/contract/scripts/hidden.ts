/*
 * `api:hidden`: `/api/hidden/**` and `/api/feed/feedback/**`. Writes, reads of what was written (by
 * the engine and by Bun's own subscriptions feed), id errors, auth failures and CSRF failures.
 */
import type { Script, Step } from '../lib/script'

const VIDEO = 'perf0000000'

const OTHER_VIDEO = 'perf0000010'

/** Not cached locally: the lists show it with null fields. */
const UNKNOWN_VIDEO = 'dQw4w9WgXcQ'

const CHANNEL = 'UC0000000000000000000000'

const OTHER_CHANNEL = 'UC0000000000000000000001'

const UNKNOWN_CHANNEL = 'UCuAXFkgsw1L7xaCfnd5JJOw'

/** The PUT and DELETE of one mark route, with the id errors and auth failures every route shares. */
function markRoute(base: string, id: string, bad: string): Step[] {
	const path = `${base}/${id}`

	return [
		{ name: `PUT ${path}`, method: 'PUT', path },
		{ name: `PUT ${path} again`, method: 'PUT', path },
		{ name: `PUT ${base}/${bad}`, method: 'PUT', path: `${base}/${bad}` },
		{ name: `DELETE ${base}/${bad}`, method: 'DELETE', path: `${base}/${bad}` },
		{ name: `PUT ${path} anonymous`, method: 'PUT', path, as: 'anonymous' },
		{ name: `PUT ${path} revoked`, method: 'PUT', path, as: 'revoked' },
		{ name: `PUT ${path} without Origin`, method: 'PUT', path, headers: { origin: null } },
		{
			name: `PUT ${path} from another site`,
			method: 'PUT',
			path,
			headers: { origin: 'https://evil.example' },
		},
		{
			name: `PUT ${path} same-site fetch without Origin`,
			method: 'PUT',
			path,
			headers: { origin: null, 'sec-fetch-site': 'same-origin' },
		},
		{
			name: `PUT ${path} bearer, no Origin`,
			method: 'PUT',
			path,
			bearer: true,
			headers: { origin: null },
		},
		{
			name: `PUT ${path} garbage bearer`,
			method: 'PUT',
			path,
			as: 'garbage',
			headers: { origin: null },
		},
		{ name: `DELETE ${path} as bob (not marked)`, method: 'DELETE', path, as: 'bob' },
	]
}

const lists: Step[] = [
	{ name: 'GET /api/hidden', path: '/api/hidden' },
	{ name: 'GET /api/feed/feedback', path: '/api/feed/feedback' },
	{ name: 'GET /api/hidden as bob', path: '/api/hidden', as: 'bob' },
	{ name: 'GET /api/hidden bearer', path: '/api/hidden', bearer: true },
	// Bun's subscriptions feed filters the hidden channels the engine wrote
	{ name: 'GET /api/feed/subscriptions', path: '/api/feed/subscriptions' },
]

/** Channel 2 is never marked: it is here for its avatar. */
const AVATAR_CHANNELS = [
	'UC0000000000000000000000',
	'UC0000000000000000000001',
	'UC0000000000000000000002',
	'UC0000000000000000000003',
	'UC0000000000000000000004',
]

export const script: Script = {
	area: 'api:hidden',
	// Avatars in every shape `signedAvatarUrl` handles: a YouTube avatar, a banner-shaped one, the
	// proxy's own path, another host's and none
	setup: [
		`UPDATE channels SET avatarUrl = 'https://yt3.ggpht.com/ytc/AIdro_abc=s88-c-k-c0x00ffffff-no-rj' WHERE id = '${AVATAR_CHANNELS[0]}'`,
		`UPDATE channels SET avatarUrl = 'https://yt3.googleusercontent.com/x/banner=w1060-fcrop64' WHERE id = '${AVATAR_CHANNELS[1]}'`,
		`UPDATE channels SET avatarUrl = '/img/usr/own=s48-c-k' WHERE id = '${AVATAR_CHANNELS[3]}'`,
		`UPDATE channels SET avatarUrl = 'https://example.com/a b.png' WHERE id = '${AVATAR_CHANNELS[4]}'`,
	],
	steps: [
		...lists,
		{ name: 'GET /api/hidden anonymous', path: '/api/hidden', as: 'anonymous' },
		{ name: 'GET /api/hidden revoked', path: '/api/hidden', as: 'revoked' },
		{ name: 'GET /api/hidden revoked bearer', path: '/api/hidden', as: 'revoked', bearer: true },
		{ name: 'GET /api/hidden garbage bearer', path: '/api/hidden', as: 'garbage' },
		{ name: 'GET /api/hidden admin', path: '/api/hidden', as: 'admin' },
		{ name: 'GET /api/hidden no gzip', path: '/api/hidden', headers: { 'accept-encoding': null } },
		{ name: 'GET /api/hidden/ (trailing slash)', path: '/api/hidden/' },
		{ name: 'GET /api/hidden?x=1', path: '/api/hidden?x=1' },
		{ name: 'HEAD /api/hidden', method: 'HEAD', path: '/api/hidden' },
		{ name: 'POST /api/hidden (no such method)', method: 'POST', path: '/api/hidden' },
		{ name: 'OPTIONS /api/hidden', method: 'OPTIONS', path: '/api/hidden' },
		// Identity only Bun settles: a refresh cookie, the legacy session cookie
		{
			name: 'GET /api/hidden refresh cookie only',
			path: '/api/hidden',
			as: 'anonymous',
			headers: { cookie: 'rt=not-a-refresh-token' },
		},
		{
			name: 'GET /api/hidden legacy session cookie',
			path: '/api/hidden',
			headers: { cookie: 'session=old' },
		},
		{ name: 'GET /api/hidden Invidious token', path: '/api/hidden', as: 'invidious' },
		{
			name: 'GET /api/hidden gzip refused',
			path: '/api/hidden',
			headers: { 'accept-encoding': 'gzip;q=0, br' },
		},
		{
			name: 'GET /api/hidden any encoding',
			path: '/api/hidden',
			headers: { 'accept-encoding': '*' },
		},
		{
			name: 'GET /api/hidden behind a proxy',
			path: '/api/hidden',
			headers: { 'x-forwarded-for': '203.0.113.9' },
		},
		{
			name: 'PUT hidden video with a body',
			method: 'PUT',
			path: `/api/hidden/videos/${VIDEO}`,
			json: { ignored: true },
		},

		...markRoute('/api/hidden/videos', VIDEO, 'too-short'),
		{
			name: 'PUT hidden unknown video',
			method: 'PUT',
			path: `/api/hidden/videos/${UNKNOWN_VIDEO}`,
		},
		{ name: 'PUT hidden other video', method: 'PUT', path: `/api/hidden/videos/${OTHER_VIDEO}` },
		{
			name: 'PUT hidden video, encoded id',
			method: 'PUT',
			path: `/api/hidden/videos/perf000%30010`,
		},
		...markRoute('/api/hidden/channels', CHANNEL, 'not-a-channel'),
		{
			name: 'PUT hidden unknown channel',
			method: 'PUT',
			path: `/api/hidden/channels/${UNKNOWN_CHANNEL}`,
		},
		...markRoute('/api/feed/feedback/videos', OTHER_VIDEO, 'perf000000!'),
		{
			name: 'PUT feedback unknown video',
			method: 'PUT',
			path: `/api/feed/feedback/videos/${UNKNOWN_VIDEO}`,
		},
		...markRoute('/api/feed/feedback/channels', OTHER_CHANNEL, VIDEO),
		{
			name: 'PUT hidden channel with a proxy-path avatar',
			method: 'PUT',
			path: `/api/hidden/channels/${AVATAR_CHANNELS[3]}`,
		},
		{
			name: 'PUT feedback channel with another host’s avatar',
			method: 'PUT',
			path: `/api/feed/feedback/channels/${AVATAR_CHANNELS[4]}`,
		},
		{
			name: 'PUT hidden video as bob',
			method: 'PUT',
			path: `/api/hidden/videos/${VIDEO}`,
			as: 'bob',
		},

		...lists,

		{ name: 'DELETE hidden video', method: 'DELETE', path: `/api/hidden/videos/${OTHER_VIDEO}` },
		{ name: 'DELETE hidden channel', method: 'DELETE', path: `/api/hidden/channels/${CHANNEL}` },
		{
			name: 'DELETE feedback channel',
			method: 'DELETE',
			path: `/api/feed/feedback/channels/${OTHER_CHANNEL}`,
		},
		...lists,

		{ name: 'DELETE /api/hidden/videos', method: 'DELETE', path: '/api/hidden/videos' },
		{ name: 'DELETE /api/hidden/videos again', method: 'DELETE', path: '/api/hidden/videos' },
		{
			name: 'DELETE /api/hidden/videos anonymous',
			method: 'DELETE',
			path: '/api/hidden/videos',
			as: 'anonymous',
		},
		{
			name: 'DELETE /api/hidden/videos cross-site',
			method: 'DELETE',
			path: '/api/hidden/videos',
			headers: { origin: 'https://evil.example' },
		},
		...lists,
	],
}
