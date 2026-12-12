/* The `api:library` contract writes under each preference, and the `progress` limit. */
import type { Step } from '../../lib/script'
import { STUB_VIDEO, UNKNOWN_VIDEO, WATCH, preferences, seeded } from './shared'

/** The writes again with watch history, then positions, turned off. */
export const preferencesOff: Step[] = [
	preferences('preferences: no saved positions', { savePlayerPosition: false }),
	{
		name: 'PATCH a position, positions off',
		method: 'PATCH',
		path: `/api/watch/${WATCH}`,
		json: { progress: 50 },
	},
	{
		name: 'PATCH watched, positions off',
		method: 'PATCH',
		path: `/api/watch/${seeded(15)}`,
		json: { watched: true },
	},
	{
		name: 'PATCH a like, positions off',
		method: 'PATCH',
		path: `/api/watch/${seeded(15)}`,
		json: { rating: 1 },
	},
	{ name: 'GET history, positions off', path: '/api/playlists/HL' },
	{ name: 'GET /api/playlists?items=2, positions off', path: '/api/playlists?items=2' },
	{
		name: 'PUT into history, positions off',
		method: 'PUT',
		path: `/api/playlists/HL/videos/${seeded(16)}`,
	},
	preferences('preferences: no history', { watchHistory: false, savePlayerPosition: true }),
	{
		name: 'PATCH a position, history off',
		method: 'PATCH',
		path: `/api/watch/${WATCH}`,
		json: { progress: 60 },
	},
	{
		name: 'PATCH everything, history off',
		method: 'PATCH',
		path: `/api/watch/${seeded(17)}`,
		json: { rating: -1, played: true, progress: 1, watched: true },
	},
	{
		name: 'PUT into history, history off',
		method: 'PUT',
		path: `/api/playlists/HL/videos/${seeded(17)}`,
	},
	{
		name: 'PUT a stub into history, history off (Bun)',
		method: 'PUT',
		path: `/api/playlists/HL/videos/${STUB_VIDEO}`,
	},
	{
		name: 'PUT into Watch later, history off',
		method: 'PUT',
		path: `/api/playlists/WL/videos/${seeded(17)}`,
	},
	{ name: 'GET history, history off', path: '/api/playlists/HL' },
	{
		name: 'DELETE from history, history off',
		method: 'DELETE',
		path: `/api/playlists/HL/videos/${seeded(5)}`,
	},
	preferences('preferences: history back', { watchHistory: true }),
	{ name: 'GET history, history back', path: '/api/playlists/HL?q=video' },
]

/**
 * `progress`: a burst of 60, then one a second; a rating alone spends none. Bob's bucket is
 * untouched until here, so the burst runs out at the same request in both stacks: each stack has
 * its own bucket, and a long run of refusals would leave room for a refill to land between the two
 * requests of a pair.
 *
 * Every other request of the burst is a watch of a stub: the engine spends its token, then hands
 * it to Bun, which fetches the video. Bun's route must not spend it again (`X-Sousvide-Spent`), or
 * the engine stack's burst runs out at the 41st request.
 */
const burst: Step[] = Array.from({ length: 31 }, (_, index): Step[] => [
	{
		name: `PATCH a position, burst ${index + 1}`,
		method: 'PATCH',
		path: `/api/watch/${seeded(18)}`,
		as: 'bob',
		json: { progress: 1 },
	},
	{
		name: `PATCH a watch of a stub, burst ${index + 1}`,
		method: 'PATCH',
		path: `/api/watch/${STUB_VIDEO}`,
		as: 'bob',
		json: { played: true },
	},
]).flat()

export const limited: Step[] = [
	...burst,
	{
		name: 'PUT into history, limited',
		method: 'PUT',
		path: `/api/playlists/HL/videos/${seeded(19)}`,
		as: 'bob',
	},
	// Bun spends the bucket before it fetches the video, so the requests it takes are refused too
	{
		name: 'PUT a stub into history, limited',
		method: 'PUT',
		path: `/api/playlists/HL/videos/${STUB_VIDEO}`,
		as: 'bob',
	},
	{
		name: 'PUT an unknown video into history, limited',
		method: 'PUT',
		path: `/api/playlists/HL/videos/${UNKNOWN_VIDEO}`,
		as: 'bob',
	},
	{
		name: 'PATCH a watch of a stub, limited',
		method: 'PATCH',
		path: `/api/watch/${STUB_VIDEO}`,
		as: 'bob',
		json: { played: true },
	},
	{
		name: 'PATCH a like and a position of an unknown video, limited',
		method: 'PATCH',
		path: `/api/watch/${UNKNOWN_VIDEO}`,
		as: 'bob',
		json: { rating: 1, progress: 3 },
	},
	{
		name: 'PATCH a like, limited bucket',
		method: 'PATCH',
		path: `/api/watch/${seeded(19)}`,
		as: 'bob',
		json: { rating: 1 },
	},
	{
		name: 'PUT into Watch later, limited bucket',
		method: 'PUT',
		path: `/api/playlists/WL/videos/${seeded(19)}`,
		as: 'bob',
	},
	// The legacy cookie makes the engine hand the request to Bun before any limit: one bucket
	{
		name: 'PATCH a position with a legacy session cookie too, limited',
		method: 'PATCH',
		path: `/api/watch/${seeded(18)}`,
		as: 'bob',
		bearer: true,
		headers: { cookie: 'session=x' },
		json: { progress: 4 },
	},
	{
		name: 'PATCH a position as alice, her own bucket',
		method: 'PATCH',
		path: `/api/watch/${seeded(18)}`,
		json: { progress: 2 },
	},
]
