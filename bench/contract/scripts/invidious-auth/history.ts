/* History writes (watches, the `progress` limit, watch history off) and subscriptions. */
import type { Step } from '../../lib/script'
import { ALICE_ID } from '../../lib/users'
import {
	STUB_VIDEO,
	UNKNOWN_VIDEO,
	channel,
	cookie,
	failed,
	feedDocument,
	historyDocument,
	iv,
	seeded,
	subscriptionList,
} from './shared'

export const history: Step[] = [
	iv({ name: 'iv: history', path: '/api/v1/auth/history', contract: historyDocument }),
	iv({
		name: 'iv: history page 2 of 5',
		path: '/api/v1/auth/history?page=2&max_results=5',
		contract: historyDocument,
	}),
	iv({
		name: 'iv: history max_results=0',
		path: '/api/v1/auth/history?max_results=0',
		contract: historyDocument,
	}),
	iv({
		name: 'iv: history max_results=1000',
		path: '/api/v1/auth/history?max_results=1000&page=1',
		contract: historyDocument,
	}),
	iv({
		name: 'iv: history max_results=1001',
		path: '/api/v1/auth/history?max_results=1001',
		contract: failed,
	}),
	iv({
		name: 'iv: history page=0',
		path: '/api/v1/auth/history?page=0&max_results=x',
		contract: failed,
	}),
	iv({ name: 'iv: history page=1.0', path: '/api/v1/auth/history?page=1.0', contract: failed }),
	iv({ name: 'iv: watch', method: 'POST', path: `/api/v1/auth/history/${seeded(362)}` }),
	iv({ name: 'iv: watch again', method: 'POST', path: `/api/v1/auth/history/${seeded(363)}` }),
	iv({
		name: 'iv: watch the first again',
		method: 'POST',
		path: `/api/v1/auth/history/${seeded(362)}`,
	}),
	iv({
		name: 'iv: history after watches',
		path: '/api/v1/auth/history?max_results=4',
		contract: historyDocument,
	}),
	iv({
		name: 'iv: watch a stub (Bun)',
		method: 'POST',
		path: `/api/v1/auth/history/${STUB_VIDEO}`,
	}),
	iv({
		name: 'iv: watch an unknown video (Bun)',
		method: 'POST',
		path: `/api/v1/auth/history/${UNKNOWN_VIDEO}`,
		contract: failed,
	}),
	iv({
		name: 'iv: watch a bad id',
		method: 'POST',
		path: '/api/v1/auth/history/perf0000001',
		contract: failed,
	}),
	iv({
		name: 'iv: watch a short id',
		method: 'POST',
		path: '/api/v1/auth/history/abc',
		contract: failed,
	}),
	iv({ name: 'iv: unwatch', method: 'DELETE', path: `/api/v1/auth/history/${seeded(363)}` }),
	iv({
		name: 'iv: unwatch what was never watched',
		method: 'DELETE',
		path: `/api/v1/auth/history/${seeded(364)}`,
	}),
	iv({
		name: 'iv: unwatch a bad id',
		method: 'DELETE',
		path: '/api/v1/auth/history/x',
		contract: failed,
	}),
	iv({
		name: 'iv: history after an unwatch',
		path: '/api/v1/auth/history?max_results=4',
		contract: historyDocument,
	}),
	// Bun's own reads of what the engine wrote
	{ name: 'iv: GET /api/watch after a watch (Bun)', path: `/api/watch/${seeded(362)}` },
	{
		name: 'iv: GET /api/v1/playlists/HL (Bun)',
		path: `/api/v1/playlists/HL${ALICE_ID}`,
		as: 'invidious',
	},
	// Watch history off: a watch is 409, before Bun would fetch anything
	cookie({
		name: 'iv: preferences, history off',
		method: 'PATCH',
		path: '/api/account/preferences',
		json: { watchHistory: false },
	}),
	iv({
		name: 'iv: watch, history off',
		method: 'POST',
		path: `/api/v1/auth/history/${seeded(365)}`,
		contract: failed,
	}),
	iv({
		name: 'iv: watch a stub, history off',
		method: 'POST',
		path: `/api/v1/auth/history/${STUB_VIDEO}`,
		contract: failed,
	}),
	iv({
		name: 'iv: add to HL, history off',
		method: 'POST',
		path: '/api/v1/auth/playlists/HL/videos',
		json: { videoId: seeded(365) },
		contract: failed,
	}),
	iv({
		name: 'iv: unwatch, history off',
		method: 'DELETE',
		path: `/api/v1/auth/history/${seeded(362)}`,
	}),
	iv({
		name: 'iv: history, history off',
		path: '/api/v1/auth/history?max_results=3',
		contract: historyDocument,
	}),
	cookie({
		name: 'iv: preferences, history back',
		method: 'PATCH',
		path: '/api/account/preferences',
		json: { watchHistory: true },
	}),
	/*
	 * The `progress` bucket: a burst of 60, then one a second. The admin's is untouched until here.
	 * Every other watch is of a stub, which the engine spends, then hands to Bun (it fetches the
	 * video): each spends one token, so the burst would run out at the 41st if Bun's route spent the
	 * forwarded ones again.
	 */
	...Array.from({ length: 31 }, (_, index): Step[] => [
		{
			name: `iv: watch, burst ${index + 1}`,
			method: 'POST',
			path: `/api/v1/auth/history/${seeded(366)}`,
			as: 'admin',
		},
		{
			name: `iv: watch a stub, burst ${index + 1}`,
			method: 'POST',
			path: `/api/v1/auth/history/${STUB_VIDEO}`,
			as: 'admin',
		},
	]).flat(),
	{
		name: 'iv: watch, limited',
		method: 'POST',
		path: `/api/v1/auth/history/${seeded(366)}`,
		as: 'admin',
	},
	{
		name: 'iv: watch a stub, limited',
		method: 'POST',
		path: `/api/v1/auth/history/${STUB_VIDEO}`,
		as: 'admin',
		contract: failed,
	},
	{
		name: 'iv: watch an unknown video, limited',
		method: 'POST',
		path: `/api/v1/auth/history/${UNKNOWN_VIDEO}`,
		as: 'admin',
		contract: failed,
	},
	{
		name: 'iv: native watch of a stub, limited bucket',
		method: 'PATCH',
		path: `/api/watch/${STUB_VIDEO}`,
		as: 'admin',
		json: { played: true },
	},
	{
		name: 'iv: native PUT of an unknown video into history, limited bucket',
		method: 'PUT',
		path: `/api/playlists/HL/videos/${UNKNOWN_VIDEO}`,
		as: 'admin',
	},
	{
		name: 'iv: watch a bad id, limited',
		method: 'POST',
		path: '/api/v1/auth/history/bad',
		as: 'admin',
		contract: failed,
	},
	{
		name: 'iv: unwatch, limited bucket',
		method: 'DELETE',
		path: `/api/v1/auth/history/${seeded(366)}`,
		as: 'admin',
	},
	{
		name: 'iv: native history write, limited bucket',
		method: 'PUT',
		path: `/api/playlists/HL/videos/${seeded(367)}`,
		as: 'admin',
	},
	iv({
		name: 'iv: watch as alice, her own bucket',
		method: 'POST',
		path: `/api/v1/auth/history/${seeded(368)}`,
	}),
]

export const subscriptions: Step[] = [
	iv({
		name: 'iv: unsubscribe',
		method: 'DELETE',
		path: `/api/v1/auth/subscriptions/${channel(5)}`,
	}),
	iv({
		name: 'iv: unsubscribe again',
		method: 'DELETE',
		path: `/api/v1/auth/subscriptions/${channel(5)}`,
	}),
	iv({
		name: 'iv: unsubscribe a bad id',
		method: 'DELETE',
		path: '/api/v1/auth/subscriptions/UC123',
		contract: failed,
	}),
	iv({
		name: 'iv: subscriptions after',
		path: '/api/v1/auth/subscriptions',
		contract: subscriptionList,
	}),
	iv({ name: 'iv: feed after', path: '/api/v1/auth/feed?max_results=30', contract: feedDocument }),
	// Subscribing needs the channel's metadata: Bun's, which can't reach YouTube here
	iv({
		name: 'iv: subscribe (Bun)',
		method: 'POST',
		path: `/api/v1/auth/subscriptions/${channel(5)}`,
	}),
	iv({
		name: 'iv: subscribe a bad id',
		method: 'POST',
		path: '/api/v1/auth/subscriptions/nope',
		contract: failed,
	}),
	{
		name: 'iv: subscribe anonymous',
		method: 'POST',
		path: `/api/v1/auth/subscriptions/${channel(5)}`,
		as: 'anonymous',
		contract: failed,
	},
	iv({ name: 'iv: clear history', method: 'DELETE', path: '/api/v1/auth/history' }),
	iv({
		name: 'iv: history after clearing',
		path: '/api/v1/auth/history',
		contract: historyDocument,
	}),
	{
		name: 'iv: clear history, anonymous',
		method: 'DELETE',
		path: '/api/v1/auth/history',
		as: 'anonymous',
		contract: failed,
	},
	{
		name: 'iv: GET /api/v1/playlists/HL after clearing (Bun)',
		path: `/api/v1/playlists/HL${ALICE_ID}`,
		as: 'invidious',
	},
]
