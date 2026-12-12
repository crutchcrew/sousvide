/* The `api:library` contract reads: lists, pages, cursors, search, and who may see what. */
import type { Step } from '../../lib/script'
import { ALICE_ID, BOB_ID } from '../../lib/users'
import {
	BOB_PRIVATE,
	BOB_PUBLIC,
	BOB_UNLISTED,
	LONG,
	MINE,
	UNKNOWN_VIDEO,
	YOUTUBE_PLAYLIST,
	cursor,
	lists,
	ranks,
} from './shared'

export const reads: Step[] = [
	...lists,
	{ name: 'GET /api/playlists?items=20', path: '/api/playlists?items=20' },
	{ name: 'GET /api/playlists?items=0', path: '/api/playlists?items=0' },
	{ name: 'GET /api/playlists?items=21', path: '/api/playlists?items=21' },
	{ name: 'GET /api/playlists?items=1.5', path: '/api/playlists?items=1.5' },
	{ name: 'GET /api/playlists?items=', path: '/api/playlists?items=' },
	{ name: 'GET /api/playlists?contains=bad', path: '/api/playlists?contains=bad' },
	{
		name: 'GET /api/playlists?contains=bad&items=99 (items first)',
		path: '/api/playlists?contains=bad&items=99',
	},
	{ name: 'GET /api/playlists?contains=unknown', path: `/api/playlists?contains=${UNKNOWN_VIDEO}` },
	{ name: 'GET /api/playlists as bob', path: '/api/playlists?items=5', as: 'bob' },
	{ name: 'GET /api/playlists as admin', path: '/api/playlists', as: 'admin' },
	{ name: 'GET /api/playlists bearer', path: '/api/playlists', bearer: true },
	{ name: 'GET /api/playlists anonymous', path: '/api/playlists', as: 'anonymous' },
	{ name: 'GET /api/playlists revoked', path: '/api/playlists', as: 'revoked' },
	{ name: 'GET /api/playlists garbage bearer', path: '/api/playlists', as: 'garbage' },
	{ name: 'GET /api/playlists Invidious token', path: '/api/playlists', as: 'invidious' },
	{
		name: 'GET /api/playlists no gzip',
		path: '/api/playlists',
		headers: { 'accept-encoding': null },
	},
	{ name: 'HEAD /api/playlists', method: 'HEAD', path: '/api/playlists' },
	{ name: 'GET /api/playlists/ (trailing slash)', path: '/api/playlists/' },

	{ name: 'GET a long playlist', path: `/api/playlists/${LONG}` },
	{
		name: 'GET a long playlist, page 2',
		path: `/api/playlists/${LONG}?cursor=${cursor(LONG, ranks(130)[99] ?? '')}`,
	},
	{
		name: 'GET a long playlist, a cursor past the end',
		path: `/api/playlists/${LONG}?cursor=${cursor(LONG, 'zz')}`,
	},
	{
		name: 'GET history, page 2',
		path: `/api/playlists/HL?cursor=${cursor(`HL${ALICE_ID}`, 'aZ')}`,
	},
	{
		name: 'GET history, a cursor of another playlist',
		path: `/api/playlists/HL?cursor=${cursor(`WL${ALICE_ID}`, 'a0')}`,
	},
	{
		name: 'GET history, a cursor of another kind',
		path: `/api/playlists/HL?cursor=${cursor(`HL${ALICE_ID}`, 'a0', 'feed')}`,
	},
	{
		name: 'GET history, an empty-rank cursor',
		path: `/api/playlists/HL?cursor=${cursor(`HL${ALICE_ID}`, '')}`,
	},
	{ name: 'GET history, a garbage cursor', path: '/api/playlists/HL?cursor=garbage' },
	{ name: 'GET history, an empty cursor', path: '/api/playlists/HL?cursor=' },
	{ name: 'GET history?q=video 4', path: '/api/playlists/HL?q=video%204' },
	{
		name: 'GET history?q= PERFORMANCE  video',
		path: '/api/playlists/HL?q=%20PERFORMANCE%20%20video',
	},
	{ name: 'GET history?q=nothing', path: '/api/playlists/HL?q=nothing-matches' },
	{ name: 'GET history?q=%', path: '/api/playlists/HL?q=%25' },
	{ name: 'GET history?q=201 characters', path: `/api/playlists/HL?q=${'x'.repeat(201)}` },
	{
		name: 'GET history?q=200 characters, padded',
		path: `/api/playlists/HL?q=%20${'é'.repeat(200)}%20`,
	},
	{
		name: 'GET history?q=, cursor and query',
		path: `/api/playlists/HL?q=video&cursor=${cursor(`HL${ALICE_ID}`, 'a9')}`,
	},
	{ name: 'GET my private playlist', path: `/api/playlists/${MINE}` },
	{ name: 'GET bob’s public playlist', path: `/api/playlists/${BOB_PUBLIC}` },
	{ name: 'GET bob’s unlisted playlist', path: `/api/playlists/${BOB_UNLISTED}` },
	{ name: 'GET bob’s private playlist', path: `/api/playlists/${BOB_PRIVATE}` },
	{ name: 'GET bob’s history by its id', path: `/api/playlists/HL${BOB_ID}` },
	{ name: 'GET my history by its id', path: `/api/playlists/HL${ALICE_ID}` },
	{ name: 'GET bob’s public playlist as bob', path: `/api/playlists/${BOB_PUBLIC}`, as: 'bob' },
	{ name: 'GET a YouTube playlist (Bun)', path: `/api/playlists/${YOUTUBE_PLAYLIST}` },
	{ name: 'GET /api/playlists/x', path: '/api/playlists/x' },
	{ name: 'GET /api/playlists/bad!id', path: '/api/playlists/bad!id' },
	{ name: 'GET /api/playlists/WL anonymous', path: '/api/playlists/WL', as: 'anonymous' },
	{
		name: 'GET bob’s public playlist anonymous',
		path: `/api/playlists/${BOB_PUBLIC}`,
		as: 'anonymous',
	},
	{ name: 'GET /api/playlists/WL revoked', path: '/api/playlists/WL', as: 'revoked' },
	{ name: 'GET /api/playlists/WL bearer', path: '/api/playlists/WL', bearer: true },
	{ name: 'GET /api/playlists/WL Invidious token', path: '/api/playlists/WL', as: 'invidious' },
]
