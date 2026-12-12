/* The `api:library` contract steps that add videos to playlists and take them out. */
import type { Step } from '../../lib/script'
import {
	BOB_PRIVATE,
	BOB_PUBLIC,
	LIVE_VIDEO,
	LL_VIDEO,
	MINE,
	STUB_VIDEO,
	UNKNOWN_VIDEO,
	WILD_VIDEO,
	WL_VIDEO,
	guarded,
	lists,
	seeded,
} from './shared'

export const added: Step[] = [
	{ name: 'PUT into Watch later', method: 'PUT', path: `/api/playlists/WL/videos/${WL_VIDEO}` },
	{
		name: 'PUT into Watch later again',
		method: 'PUT',
		path: `/api/playlists/WL/videos/${WL_VIDEO}`,
	},
	{
		name: 'PUT another into Watch later',
		method: 'PUT',
		path: `/api/playlists/WL/videos/${seeded(4)}`,
	},
	{
		name: 'PUT a third into Watch later',
		method: 'PUT',
		path: `/api/playlists/WL/videos/${WILD_VIDEO}`,
	},
	{ name: 'PUT into Liked', method: 'PUT', path: `/api/playlists/LL/videos/${LL_VIDEO}` },
	{ name: 'PUT into Liked again', method: 'PUT', path: `/api/playlists/LL/videos/${LL_VIDEO}` },
	{
		name: 'PUT into history (a first watch)',
		method: 'PUT',
		path: `/api/playlists/HL/videos/${seeded(50)}`,
	},
	{
		name: 'PUT into history (a repeat)',
		method: 'PUT',
		path: `/api/playlists/HL/videos/${seeded(50)}`,
	},
	{
		name: 'PUT into history (a repeat of a seeded watch)',
		method: 'PUT',
		path: `/api/playlists/HL/videos/${seeded(5)}`,
	},
	{
		name: 'PUT a seeded watch into history',
		method: 'PUT',
		path: `/api/playlists/HL/videos/${seeded(20)}`,
	},
	{
		name: 'PUT into my playlist',
		method: 'PUT',
		path: `/api/playlists/${MINE}/videos/${seeded(6)}`,
	},
	{
		name: 'PUT a livestream into my playlist',
		method: 'PUT',
		path: `/api/playlists/${MINE}/videos/${LIVE_VIDEO}`,
	},
	{
		name: 'PUT an unknown video (Bun)',
		method: 'PUT',
		path: `/api/playlists/WL/videos/${UNKNOWN_VIDEO}`,
	},
	{ name: 'PUT a stub (Bun)', method: 'PUT', path: `/api/playlists/WL/videos/${STUB_VIDEO}` },
	{
		name: 'PUT a stub into history (Bun)',
		method: 'PUT',
		path: `/api/playlists/HL/videos/${STUB_VIDEO}`,
	},
	{ name: 'PUT a bad video id', method: 'PUT', path: '/api/playlists/WL/videos/perf0000001' },
	{ name: 'PUT a bad playlist id', method: 'PUT', path: `/api/playlists/x/videos/${WL_VIDEO}` },
	{
		name: 'PUT into bob’s public playlist',
		method: 'PUT',
		path: `/api/playlists/${BOB_PUBLIC}/videos/${WL_VIDEO}`,
	},
	{
		name: 'PUT into bob’s private playlist',
		method: 'PUT',
		path: `/api/playlists/${BOB_PRIVATE}/videos/${WL_VIDEO}`,
	},
	{
		name: 'PUT an unknown video into bob’s playlist (ownership first)',
		method: 'PUT',
		path: `/api/playlists/${BOB_PUBLIC}/videos/${UNKNOWN_VIDEO}`,
	},
	{
		name: 'PUT into no such playlist',
		method: 'PUT',
		path: `/api/playlists/PL-nothing-here/videos/${WL_VIDEO}`,
	},
	{
		name: 'PUT into bob’s playlist as bob',
		method: 'PUT',
		path: `/api/playlists/${BOB_PUBLIC}/videos/${WL_VIDEO}`,
		as: 'bob',
	},
	{
		name: 'PUT into Liked as bob',
		method: 'PUT',
		path: `/api/playlists/LL/videos/${LL_VIDEO}`,
		as: 'bob',
	},
	{
		name: 'PUT with a body',
		method: 'PUT',
		path: `/api/playlists/WL/videos/${seeded(7)}`,
		json: { ignored: true },
	},
	...guarded({
		name: 'PUT into Watch later',
		method: 'PUT',
		path: `/api/playlists/WL/videos/${seeded(8)}`,
	}),
	{
		name: 'GET /api/playlists?contains after adding',
		path: `/api/playlists?items=4&contains=${WL_VIDEO}`,
	},
	{ name: 'GET Watch later?q=_', path: '/api/playlists/WL?q=_' },
	{ name: 'GET Watch later?q=100%', path: '/api/playlists/WL?q=100%25' },
]

export const removed: Step[] = [
	{
		name: 'DELETE from Watch later',
		method: 'DELETE',
		path: `/api/playlists/WL/videos/${WL_VIDEO}`,
	},
	{ name: 'DELETE it again', method: 'DELETE', path: `/api/playlists/WL/videos/${WL_VIDEO}` },
	{ name: 'DELETE from Liked', method: 'DELETE', path: `/api/playlists/LL/videos/${LL_VIDEO}` },
	{
		name: 'DELETE from Liked, not in it',
		method: 'DELETE',
		path: `/api/playlists/LL/videos/${seeded(9)}`,
	},
	{ name: 'DELETE from history', method: 'DELETE', path: `/api/playlists/HL/videos/${seeded(20)}` },
	{
		name: 'DELETE an unknown video',
		method: 'DELETE',
		path: `/api/playlists/WL/videos/${UNKNOWN_VIDEO}`,
	},
	{
		name: 'DELETE from bob’s playlist',
		method: 'DELETE',
		path: `/api/playlists/${BOB_PUBLIC}/videos/${seeded(30)}`,
	},
	{
		name: 'DELETE from bob’s private playlist',
		method: 'DELETE',
		path: `/api/playlists/${BOB_PRIVATE}/videos/${seeded(30)}`,
	},
	{ name: 'DELETE a bad video id', method: 'DELETE', path: '/api/playlists/WL/videos/x' },
	...guarded({
		name: 'DELETE from Watch later',
		method: 'DELETE',
		path: `/api/playlists/WL/videos/${seeded(4)}`,
	}),
	{
		name: 'DELETE every video of my playlist',
		method: 'DELETE',
		path: `/api/playlists/${MINE}/videos`,
	},
	{ name: 'DELETE every like', method: 'DELETE', path: '/api/playlists/LL/videos' },
	{ name: 'DELETE every like again', method: 'DELETE', path: '/api/playlists/LL/videos' },
	{ name: 'DELETE the history', method: 'DELETE', path: '/api/playlists/HL/videos' },
	{
		name: 'DELETE every video of bob’s playlist',
		method: 'DELETE',
		path: `/api/playlists/${BOB_PUBLIC}/videos`,
	},
	{
		name: 'DELETE every video of no playlist',
		method: 'DELETE',
		path: '/api/playlists/PL-nothing-here/videos',
	},
	{ name: 'DELETE every video, bad id', method: 'DELETE', path: '/api/playlists/!/videos' },
	...guarded({ name: 'DELETE every video', method: 'DELETE', path: '/api/playlists/WL/videos' }),
	{
		name: 'DELETE every like as bob',
		method: 'DELETE',
		path: '/api/playlists/LL/videos',
		as: 'bob',
	},
	{ name: 'GET history after clearing', path: '/api/playlists/HL' },
	...lists,
]
