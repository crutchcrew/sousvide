/* The feed and the reads: History, playlists, entries, subscriptions and notifications. */
import type { Step } from '../../lib/script'
import { ALICE_ID, BOB_ID } from '../../lib/users'
import {
	BOB_PRIVATE,
	BOB_PUBLIC,
	BOB_UNLISTED,
	LONG,
	MINE,
	failed,
	feedDocument,
	iv,
	playlistDocument,
	playlistList,
	subscriptionList,
} from './shared'

export const feed: Step[] = [
	iv({ name: 'iv: feed', path: '/api/v1/auth/feed', contract: feedDocument }),
	iv({
		name: 'iv: feed page 3 of 100',
		path: '/api/v1/auth/feed?max_results=100&page=3',
		contract: feedDocument,
	}),
	iv({
		name: 'iv: feed past the offset cap',
		path: '/api/v1/auth/feed?max_results=100&page=60',
		contract: feedDocument,
	}),
	iv({
		name: 'iv: feed max_results=0',
		path: '/api/v1/auth/feed?max_results=0',
		contract: feedDocument,
	}),
	iv({
		name: 'iv: feed max_results=abc&page=-1',
		path: '/api/v1/auth/feed?max_results=abc&page=-1',
		contract: feedDocument,
	}),
	iv({
		name: 'iv: feed max_results=1e1&page=0x2',
		path: '/api/v1/auth/feed?max_results=1e1&page=0x2',
		contract: feedDocument,
	}),
	iv({
		name: 'iv: feed max_results=2.5',
		path: '/api/v1/auth/feed?max_results=2.5&page=2',
		contract: feedDocument,
	}),
	iv({
		name: 'iv: feed page=9007199254740993',
		path: '/api/v1/auth/feed?page=9007199254740993',
		contract: feedDocument,
	}),
	{
		name: 'iv: feed of a user with no subscriptions',
		path: '/api/v1/auth/feed',
		as: 'admin',
		contract: feedDocument,
	},
]

export const reads: Step[] = [
	iv({ name: 'iv: playlists', path: '/api/v1/auth/playlists', contract: playlistList }),
	{
		name: 'iv: playlists of bob',
		path: '/api/v1/auth/playlists',
		as: 'bob',
		contract: playlistList,
	},
	iv({
		name: 'iv: my playlist',
		path: `/api/v1/auth/playlists/${MINE}`,
		contract: playlistDocument,
	}),
	iv({
		name: 'iv: a long playlist',
		path: `/api/v1/auth/playlists/${LONG}`,
		contract: playlistDocument,
	}),
	iv({
		name: 'iv: a long playlist, page 2',
		path: `/api/v1/auth/playlists/${LONG}?page=2`,
		contract: playlistDocument,
	}),
	iv({
		name: 'iv: a long playlist, page 3',
		path: `/api/v1/auth/playlists/${LONG}?page=3`,
		contract: playlistDocument,
	}),
	iv({
		name: 'iv: a playlist, page 0',
		path: `/api/v1/auth/playlists/${MINE}?page=0`,
		contract: failed,
	}),
	iv({
		name: 'iv: a playlist, page abc',
		path: `/api/v1/auth/playlists/${MINE}?page=abc`,
		contract: failed,
	}),
	iv({
		name: 'iv: a missing playlist, page abc',
		path: '/api/v1/auth/playlists/nope?page=abc',
		contract: failed,
	}),
	iv({
		name: 'iv: bob public',
		path: `/api/v1/auth/playlists/${BOB_PUBLIC}`,
		contract: playlistDocument,
	}),
	iv({
		name: 'iv: bob unlisted',
		path: `/api/v1/auth/playlists/${BOB_UNLISTED}`,
		contract: playlistDocument,
	}),
	iv({ name: 'iv: bob private', path: `/api/v1/auth/playlists/${BOB_PRIVATE}`, contract: failed }),
	iv({ name: 'iv: WL', path: '/api/v1/auth/playlists/WL', contract: playlistDocument }),
	iv({ name: 'iv: LL', path: '/api/v1/auth/playlists/LL', contract: playlistDocument }),
	iv({ name: 'iv: HL', path: '/api/v1/auth/playlists/HL', contract: playlistDocument }),
	iv({
		name: 'iv: WL by its id',
		path: `/api/v1/auth/playlists/WL${ALICE_ID}`,
		contract: playlistDocument,
	}),
	iv({
		name: "iv: bob's WL by its id",
		path: `/api/v1/auth/playlists/WL${BOB_ID}`,
		contract: failed,
	}),
	iv({
		name: 'iv: a YouTube playlist id',
		path: '/api/v1/auth/playlists/PLx0sYbCqOb8TBPRdmBHs5Iftvv9TPboYG',
		contract: failed,
	}),
	iv({ name: 'iv: subscriptions', path: '/api/v1/auth/subscriptions', contract: subscriptionList }),
	{
		name: 'iv: subscriptions of the admin',
		path: '/api/v1/auth/subscriptions',
		as: 'admin',
		contract: subscriptionList,
	},
	iv({ name: 'iv: notifications', path: '/api/v1/auth/notifications', contract: failed }),
	{
		name: 'iv: notifications anonymous',
		path: '/api/v1/auth/notifications',
		as: 'anonymous',
		contract: failed,
	},
	iv({
		name: 'iv: notification topics',
		method: 'POST',
		path: '/api/v1/auth/notifications',
		text: 'topics=UC1',
	}),
	{
		name: 'iv: notification topics anonymous',
		method: 'POST',
		path: '/api/v1/auth/notifications',
		as: 'anonymous',
		contract: failed,
	},
]
