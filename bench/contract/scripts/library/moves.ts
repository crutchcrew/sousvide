/* The `api:library` contract steps that reorder a playlist. */
import type { Step } from '../../lib/script'
import { BOB_PUBLIC, LL_VIDEO, LONG, WILD_VIDEO, WL_VIDEO, guarded, seeded } from './shared'

export const moved: Step[] = [
	{
		name: 'PATCH to the top',
		method: 'PATCH',
		path: `/api/playlists/WL/videos/${WL_VIDEO}`,
		json: { after: null },
	},
	{
		name: 'PATCH below another',
		method: 'PATCH',
		path: `/api/playlists/WL/videos/${WL_VIDEO}`,
		json: { after: seeded(4) },
	},
	{
		name: 'PATCH to the bottom',
		method: 'PATCH',
		path: `/api/playlists/WL/videos/${seeded(4)}`,
		json: { after: WL_VIDEO },
	},
	{
		name: 'PATCH below the one already above',
		method: 'PATCH',
		path: `/api/playlists/WL/videos/${WILD_VIDEO}`,
		json: { after: WL_VIDEO },
	},
	{
		name: 'PATCH after itself',
		method: 'PATCH',
		path: `/api/playlists/WL/videos/${WL_VIDEO}`,
		json: { after: WL_VIDEO },
	},
	{
		name: 'PATCH after a video not in it',
		method: 'PATCH',
		path: `/api/playlists/WL/videos/${WL_VIDEO}`,
		json: { after: seeded(9) },
	},
	{
		name: 'PATCH a video not in it',
		method: 'PATCH',
		path: `/api/playlists/WL/videos/${seeded(9)}`,
		json: { after: null },
	},
	{
		name: 'PATCH without after',
		method: 'PATCH',
		path: `/api/playlists/WL/videos/${WL_VIDEO}`,
		json: {},
	},
	{
		name: 'PATCH a numeric after',
		method: 'PATCH',
		path: `/api/playlists/WL/videos/${WL_VIDEO}`,
		json: { after: 5 },
	},
	{
		name: 'PATCH a bad after',
		method: 'PATCH',
		path: `/api/playlists/WL/videos/${WL_VIDEO}`,
		json: { after: 'bad' },
	},
	{
		name: 'PATCH an array',
		method: 'PATCH',
		path: `/api/playlists/WL/videos/${WL_VIDEO}`,
		json: [],
	},
	{
		name: 'PATCH bad JSON',
		method: 'PATCH',
		path: `/api/playlists/WL/videos/${WL_VIDEO}`,
		text: '{',
	},
	{
		name: 'PATCH a body over 256 bytes',
		method: 'PATCH',
		path: `/api/playlists/WL/videos/${WL_VIDEO}`,
		json: { after: null, pad: 'x'.repeat(300) },
	},
	{
		name: 'PATCH history',
		method: 'PATCH',
		path: `/api/playlists/HL/videos/${seeded(5)}`,
		json: { after: null },
	},
	{
		name: 'PATCH history, a missing video',
		method: 'PATCH',
		path: `/api/playlists/HL/videos/${seeded(9)}`,
		json: { after: null },
	},
	{
		name: 'PATCH in Liked',
		method: 'PATCH',
		path: `/api/playlists/LL/videos/${LL_VIDEO}`,
		json: { after: null },
	},
	{
		name: 'PATCH in my long playlist',
		method: 'PATCH',
		path: `/api/playlists/${LONG}/videos/${seeded(103)}`,
		json: { after: seeded(160) },
	},
	{
		name: 'PATCH in bob’s playlist',
		method: 'PATCH',
		path: `/api/playlists/${BOB_PUBLIC}/videos/${seeded(30)}`,
		json: { after: null },
	},
	{
		name: 'PATCH in bob’s playlist, bad JSON (ownership first)',
		method: 'PATCH',
		path: `/api/playlists/${BOB_PUBLIC}/videos/${seeded(30)}`,
		text: '{',
	},
	{
		name: 'PATCH a bad video id',
		method: 'PATCH',
		path: '/api/playlists/WL/videos/bad',
		json: { after: null },
	},
	...guarded({
		name: 'PATCH a move',
		method: 'PATCH',
		path: `/api/playlists/WL/videos/${WL_VIDEO}`,
		json: { after: null },
	}),
	{ name: 'GET Watch later after moving', path: '/api/playlists/WL' },
	{ name: 'GET the long playlist after moving', path: `/api/playlists/${LONG}` },
]
