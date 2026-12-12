/* Who may call `/api/v1/auth/*`: credentials, scopes, CSRF, and what the route table leaves to Bun. */
import type { Step } from '../../lib/script'
import {
	BROKEN,
	MINE,
	SCOPED,
	cookie,
	failed,
	feedDocument,
	iv,
	playlistList,
	seeded,
	token,
	withToken,
} from './shared'

export const credentials: Step[] = [
	{ name: 'iv: feed anonymous', path: '/api/v1/auth/feed', as: 'anonymous', contract: failed },
	{ name: 'iv: feed garbage token', path: '/api/v1/auth/feed', as: 'garbage', contract: failed },
	{ name: 'iv: feed revoked cookie', path: '/api/v1/auth/feed', as: 'revoked', contract: failed },
	withToken(token('nobodyHasThisToken'), {
		name: 'iv: feed unknown token',
		path: '/api/v1/auth/feed',
		contract: failed,
	}),
	cookie({
		name: 'iv: playlists by cookie',
		path: '/api/v1/auth/playlists',
		contract: playlistList,
	}),
	{
		name: 'iv: playlists by SID cookie',
		path: '/api/v1/auth/playlists',
		as: 'anonymous',
		headers: { cookie: `SID=${SCOPED}` },
		contract: playlistList,
	},
	// Basic credentials: Bun checks the password (the engine hands the request on)
	{
		name: 'iv: playlists by Basic (Bun)',
		path: '/api/v1/auth/playlists',
		as: 'anonymous',
		headers: { authorization: `Basic ${btoa('perf_user_1:perf-password-123')}` },
	},
	// A bearer access token of the app is no Invidious credential
	{
		name: 'iv: playlists by app bearer',
		path: '/api/v1/auth/playlists',
		bearer: true,
		contract: failed,
	},
	// Scopes: `GET:playlists*`, `post;DELETE:history*` and `:feed`
	withToken(SCOPED, {
		name: 'iv: scoped feed',
		path: '/api/v1/auth/feed?max_results=2',
		contract: feedDocument,
	}),
	withToken(SCOPED, { name: 'iv: scoped playlists', path: '/api/v1/auth/playlists' }),
	withToken(SCOPED, { name: 'iv: scoped playlist', path: `/api/v1/auth/playlists/${MINE}` }),
	withToken(SCOPED, {
		name: 'iv: scoped create, out of scope',
		method: 'POST',
		path: '/api/v1/auth/playlists',
		json: { title: 'nope', privacy: 'private' },
		contract: failed,
	}),
	withToken(SCOPED, {
		name: 'iv: scoped history read, out of scope',
		path: '/api/v1/auth/history',
		contract: failed,
	}),
	withToken(SCOPED, {
		name: 'iv: scoped watch',
		method: 'POST',
		path: `/api/v1/auth/history/${seeded(360)}`,
	}),
	withToken(SCOPED, {
		name: 'iv: scoped unwatch',
		method: 'DELETE',
		path: `/api/v1/auth/history/${seeded(360)}`,
	}),
	withToken(SCOPED, {
		name: 'iv: scoped subscriptions, out of scope',
		path: '/api/v1/auth/subscriptions',
		contract: failed,
	}),
	withToken(BROKEN, {
		name: 'iv: a scope without a path',
		path: '/api/v1/auth/feed',
		contract: failed,
	}),
	// CSRF: the session cookie needs the site's origin on a write; a token is exempt
	cookie({
		name: 'iv: cookie write without Origin',
		method: 'DELETE',
		path: `/api/v1/auth/history/${seeded(361)}`,
		headers: { origin: null },
	}),
	cookie({
		name: 'iv: cookie write from another site',
		method: 'DELETE',
		path: `/api/v1/auth/history/${seeded(361)}`,
		headers: { origin: 'https://evil.example' },
	}),
	cookie({
		name: 'iv: cookie write with Sec-Fetch-Site',
		method: 'DELETE',
		path: `/api/v1/auth/history/${seeded(361)}`,
		headers: { origin: null, 'sec-fetch-site': 'same-origin' },
	}),
	iv({
		name: 'iv: token write from another site',
		method: 'DELETE',
		path: `/api/v1/auth/history/${seeded(361)}`,
		headers: { origin: 'https://evil.example' },
	}),
	// What the route table leaves to Bun
	iv({ name: 'iv: OPTIONS (Bun)', method: 'OPTIONS', path: '/api/v1/auth/playlists' }),
	iv({ name: 'iv: HEAD (Bun)', method: 'HEAD', path: '/api/v1/auth/feed' }),
	iv({ name: 'iv: trailing slash (Bun)', path: '/api/v1/auth/playlists/' }),
	iv({ name: 'iv: unknown path (Bun)', path: '/api/v1/auth/nothing' }),
]
