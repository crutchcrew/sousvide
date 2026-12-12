/* Playlist writes: create, update and delete, with their validation in the order the TS checks it. */
import type { Step } from '../../lib/script'
import {
	BOB_PRIVATE,
	BOB_PUBLIC,
	CREATED,
	DOOMED,
	failed,
	iv,
	playlistDocument,
	playlistList,
	write,
} from './shared'

const PLAYLIST_ID = /"playlistId":"(?<value>[^"]+)"/u

export const edits: Step[] = [
	write({
		name: 'iv: create',
		method: 'POST',
		path: '/api/v1/auth/playlists',
		json: { title: '  Created <here>  ', privacy: 'Public' },
		contract: playlistDocument,
		capture: {
			ivCreated: (answer) => PLAYLIST_ID.exec(answer.body)?.groups?.value,
		},
	}),
	write({
		name: 'iv: create a taken title',
		method: 'POST',
		path: '/api/v1/auth/playlists',
		json: {
			title: 'Created here',
			privacy: 'private',
		},
	}),
	write({
		name: 'iv: create without privacy',
		method: 'POST',
		path: '/api/v1/auth/playlists',
		json: { title: 'No privacy' },
	}),
	write({
		name: 'iv: create a bad privacy',
		method: 'POST',
		path: '/api/v1/auth/playlists',
		json: {
			title: 'Bad privacy',
			privacy: 'friends',
		},
	}),
	write({
		name: 'iv: create without a title',
		method: 'POST',
		path: '/api/v1/auth/playlists',
		json: { privacy: 'private' },
	}),
	write({
		name: 'iv: create a blank title',
		method: 'POST',
		path: '/api/v1/auth/playlists',
		json: {
			title: ' <> \t',
			privacy: 'private',
		},
	}),
	write({
		name: 'iv: create a numeric title',
		method: 'POST',
		path: '/api/v1/auth/playlists',
		json: {
			title: 5,
			privacy: 'private',
		},
	}),
	write({
		name: 'iv: create a null privacy',
		method: 'POST',
		path: '/api/v1/auth/playlists',
		json: {
			title: 'x',
			privacy: null,
		},
	}),
	write({
		name: 'iv: create from an array',
		method: 'POST',
		path: '/api/v1/auth/playlists',
		json: [1, 2],
	}),
	write({
		name: 'iv: create from a string',
		method: 'POST',
		path: '/api/v1/auth/playlists',
		json: 'title',
	}),
	iv({
		name: 'iv: create from bad JSON',
		method: 'POST',
		path: '/api/v1/auth/playlists',
		text: '{"title":',
		contract: failed,
	}),
	iv({
		name: 'iv: create too large',
		method: 'POST',
		path: '/api/v1/auth/playlists',
		json: { title: 'x'.repeat(5000), privacy: 'private' },
		contract: failed,
	}),
	write({
		name: 'iv: create a long title',
		method: 'POST',
		path: '/api/v1/auth/playlists',
		json: { title: `${'L'.repeat(149)}😀 cut`, privacy: 'unlisted', extra: true },
		contract: playlistDocument,
	}),
	iv({
		name: 'iv: the created playlist',
		path: `/api/v1/auth/playlists/${CREATED}`,
		contract: playlistDocument,
	}),
	write({
		name: 'iv: rename',
		method: 'PATCH',
		path: `/api/v1/auth/playlists/${CREATED}`,
		json: {
			title: ' Renamed ',
			description: 'Line one\r\nline two',
			privacy: 'UNLISTED',
		},
	}),
	write({
		name: 'iv: rename to a taken title',
		method: 'PATCH',
		path: `/api/v1/auth/playlists/${CREATED}`,
		json: {
			title: 'IV mine',
		},
	}),
	write({
		name: 'iv: rename to its own title',
		method: 'PATCH',
		path: `/api/v1/auth/playlists/${CREATED}`,
		json: {
			title: 'Renamed',
		},
	}),
	write({
		name: 'iv: patch nothing',
		method: 'PATCH',
		path: `/api/v1/auth/playlists/${CREATED}`,
		json: {},
	}),
	write({
		name: 'iv: patch a blank title',
		method: 'PATCH',
		path: `/api/v1/auth/playlists/${CREATED}`,
		json: {
			title: '<>',
			privacy: 'nope',
		},
	}),
	write({
		name: 'iv: patch a bad privacy',
		method: 'PATCH',
		path: `/api/v1/auth/playlists/${CREATED}`,
		json: {
			privacy: 'nope',
			description: 'kept?',
		},
	}),
	write({
		name: 'iv: patch a long description',
		method: 'PATCH',
		path: `/api/v1/auth/playlists/${CREATED}`,
		json: {
			description: 'd'.repeat(501),
		},
	}),
	write({
		name: 'iv: patch a description of 500 with returns',
		method: 'PATCH',
		path: `/api/v1/auth/playlists/${CREATED}`,
		json: { description: `${'d'.repeat(500)}\r\r` },
	}),
	write({
		name: 'iv: patch a numeric description',
		method: 'PATCH',
		path: `/api/v1/auth/playlists/${CREATED}`,
		json: {
			description: 1,
		},
	}),
	iv({
		name: 'iv: patch bad JSON',
		method: 'PATCH',
		path: `/api/v1/auth/playlists/${CREATED}`,
		text: 'nope',
		contract: failed,
	}),
	iv({
		name: 'iv: patch too large',
		method: 'PATCH',
		path: `/api/v1/auth/playlists/${CREATED}`,
		json: { description: 'x'.repeat(17_000) },
		contract: failed,
	}),
	iv({
		name: 'iv: the renamed playlist',
		path: `/api/v1/auth/playlists/${CREATED}`,
		contract: playlistDocument,
	}),
	write({
		name: 'iv: rename WL',
		method: 'PATCH',
		path: '/api/v1/auth/playlists/WL',
		json: { title: 'Mine now' },
	}),
	write({
		name: 'iv: blank title on WL',
		method: 'PATCH',
		path: '/api/v1/auth/playlists/WL',
		json: { title: '' },
	}),
	write({
		name: 'iv: privacy of WL',
		method: 'PATCH',
		path: '/api/v1/auth/playlists/WL',
		json: { privacy: 'public' },
	}),
	write({
		name: "iv: rename bob's public",
		method: 'PATCH',
		path: `/api/v1/auth/playlists/${BOB_PUBLIC}`,
		json: {
			title: 'Mine now',
		},
	}),
	iv({
		name: "iv: rename bob's public with bad JSON",
		method: 'PATCH',
		path: `/api/v1/auth/playlists/${BOB_PUBLIC}`,
		text: 'nope',
		contract: failed,
	}),
	write({
		name: "iv: rename bob's private",
		method: 'PATCH',
		path: `/api/v1/auth/playlists/${BOB_PRIVATE}`,
		json: {
			title: 'Mine now',
		},
	}),
	write({
		name: 'iv: rename a missing playlist',
		method: 'PATCH',
		path: '/api/v1/auth/playlists/nope',
		json: { title: 'x' },
	}),
	// Bun's own read of what the engine wrote
	{
		name: 'iv: GET /api/v1/playlists of the renamed (Bun)',
		path: `/api/v1/playlists/${CREATED}`,
		as: 'invidious',
	},
	iv({ name: 'iv: delete', method: 'DELETE', path: `/api/v1/auth/playlists/${DOOMED}` }),
	iv({
		name: 'iv: delete again',
		method: 'DELETE',
		path: `/api/v1/auth/playlists/${DOOMED}`,
		contract: failed,
	}),
	iv({
		name: 'iv: delete WL',
		method: 'DELETE',
		path: '/api/v1/auth/playlists/WL',
		contract: failed,
	}),
	iv({
		name: "iv: delete bob's public",
		method: 'DELETE',
		path: `/api/v1/auth/playlists/${BOB_PUBLIC}`,
		contract: failed,
	}),
	iv({
		name: "iv: delete bob's private",
		method: 'DELETE',
		path: `/api/v1/auth/playlists/${BOB_PRIVATE}`,
		contract: failed,
	}),
	iv({
		name: 'iv: playlists after the edits',
		path: '/api/v1/auth/playlists',
		contract: playlistList,
	}),
]
