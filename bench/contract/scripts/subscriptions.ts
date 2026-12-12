import type { Script, Step } from '../lib/script'
/*
 * `api:subscriptions`: `GET /api/subscriptions`, `PUT`/`DELETE /api/subscriptions/<channelId>` and
 * `POST /api/feed/click`. The list's `localeCompare` order over names ICU sorts apart from code
 * units, unsubscribing (with Bun's own subscriptions feed reading what the engine wrote), the PUT the
 * engine checks and hands to Bun (it needs YouTube), the click beacon's body parsing and the
 * impressions and daily counters it writes, id errors, auth failures and CSRF failures.
 */
import { ADMIN_ID, ALICE_ID, BOB_ID } from '../lib/users'

/** Seeded user N subscribes to channels `(17 N + s) % 2000` for s < 300: Alice to 0–299. */
function channel(index: number): string {
	return `UC${String(index).padStart(22, '0')}`
}

/** Names `localeCompare` orders apart from their code units: case, accents, digits, scripts. */
const TITLES = [
	'ábc',
	'Abc',
	'abc',
	'ABC',
	'Zeta',
	'zeta',
	'Ärger',
	'_under',
	'#hash',
	'日本語チャンネル',
	'Éclair',
	'eclair',
	'  spaced',
	'Ω omega',
	'10 things',
	'9 lives',
	'😀 emoji',
	'ǅ title',
	'Straße',
	"O'Brien",
]

/** The first renamed channel: Alice (0–299) and Bob (17–316) both subscribe from 17 on. */
const RENAMED = 10

/** Before the run, and before any timestamp the run writes: not normalised, the same in both stacks. */
const SHOWN = Date.now() - 3_600_000

const DAY = 86_400_000

const CLICKED = 'perf0000040'

const BOB_CLICKED = 'perf0000080'

/** Never shown to anyone. */
const UNSHOWN = 'perf0000120'

interface Impression {
	user: string
	video: string
	source: 'subscription' | 'recommendation'
	position: number
	shownAt: number
	clickedAt?: number
}

/** One impression row (`feed_events`). */
function impression({ user, video, source, position, shownAt, clickedAt }: Impression): string {
	return `INSERT INTO feed_events (userId, videoId, channelId, source, position, shownAt, clickedAt) VALUES ('${user}', '${video}', '${channel(2)}', '${source}', ${position}, ${shownAt}, ${clickedAt ?? 'NULL'})`
}

const setup = [
	...TITLES.map(
		(title, index) =>
			`UPDATE channels SET title = '${title.replaceAll("'", "''")}' WHERE id = '${channel(RENAMED + index)}'`,
	),
	`UPDATE channels SET handle = NULL WHERE id IN ('${channel(RENAMED)}', '${channel(RENAMED + 1)}')`,
	`UPDATE channels SET avatarUrl = 'https://yt3.ggpht.com/ytc/AIdro_sub=s88-c-k-c0x00ffffff-no-rj' WHERE id = '${channel(RENAMED + 2)}'`,
	`UPDATE channels SET avatarUrl = 'https://yt3.googleusercontent.com/y/banner=w1060-fcrop64' WHERE id = '${channel(RENAMED + 3)}'`,
	`UPDATE channels SET avatarUrl = '/img/usr/own=s48-c-k', deleted = 1 WHERE id = '${channel(RENAMED + 4)}'`,
	// Two channels of the same name: the list keeps the SQL order between them
	`UPDATE channels SET title = 'Twin' WHERE id IN ('${channel(200)}', '${channel(201)}')`,
	// The admin subscribes to nothing
	`DELETE FROM subscriptions WHERE userId = '${ADMIN_ID}'`,
	// Alice saw CLICKED four times, one already clicked; Bob once. A day's counters exist already.
	...(
		[
			{ source: 'recommendation', position: 2, shownAt: SHOWN },
			{ source: 'subscription', position: 7, shownAt: SHOWN - DAY },
			{ source: 'recommendation', position: 30, shownAt: SHOWN - 2 * DAY },
			{ source: 'subscription', position: 0, shownAt: SHOWN + 1000, clickedAt: SHOWN + 2000 },
		] satisfies Omit<Impression, 'user' | 'video'>[]
	).map((row) => impression({ user: ALICE_ID, video: CLICKED, ...row })),
	impression({
		user: BOB_ID,
		video: BOB_CLICKED,
		source: 'subscription',
		position: 11,
		shownAt: SHOWN,
	}),
	`INSERT INTO feed_metrics_daily (day, source, positionBucket, impressions, clicks) VALUES (${Math.floor(SHOWN / DAY)}, 'recommendation', 0, 12, 3)`,
]

/** The CSRF and auth failures every write shares, for the request `base` describes. */
function refusals(name: string, base: Pick<Step, 'method' | 'path' | 'json'>): Step[] {
	return [
		{ name: `${name} anonymous`, ...base, as: 'anonymous' },
		{ name: `${name} revoked`, ...base, as: 'revoked' },
		{ name: `${name} without Origin`, ...base, headers: { origin: null } },
		{ name: `${name} from another site`, ...base, headers: { origin: 'https://evil.example' } },
		{
			name: `${name} same-site fetch without Origin`,
			...base,
			headers: { origin: null, 'sec-fetch-site': 'same-origin' },
		},
		{
			name: `${name} cross-site fetch without Origin`,
			...base,
			headers: { origin: null, 'sec-fetch-site': 'cross-site' },
		},
		{ name: `${name} bearer, no Origin`, ...base, bearer: true, headers: { origin: null } },
		{ name: `${name} garbage bearer`, ...base, as: 'garbage', headers: { origin: null } },
		{ name: `${name} Invidious token`, ...base, as: 'invidious', headers: { origin: null } },
	]
}

/** The engine's list, then Bun's subscriptions feed, which counts and lists the same channels. */
function reads(when: string): Step[] {
	return [
		{ name: `GET /api/subscriptions ${when}`, path: '/api/subscriptions' },
		{ name: `GET /api/subscriptions as bob ${when}`, path: '/api/subscriptions', as: 'bob' },
		{ name: `GET /api/feed/subscriptions ${when}`, path: '/api/feed/subscriptions' },
		{
			name: `GET /api/feed/subscriptions as bob ${when}`,
			path: '/api/feed/subscriptions',
			as: 'bob',
		},
	]
}

const LIST = '/api/subscriptions'

/** `/api/subscriptions/<id>`. */
function at(id: string): string {
	return `${LIST}/${id}`
}

/** Steps of one method; `extra` adds the user, headers or body. */
function verb(method: string) {
	return (name: string, path: string, extra: Partial<Step> = {}): Step => ({
		name,
		method,
		path,
		...extra,
	})
}

const get = verb('GET')

const put = verb('PUT')

const del = verb('DELETE')

const post = verb('POST')

const list: Step[] = [
	...reads('at first'),
	get('GET /api/subscriptions admin (none)', LIST, { as: 'admin' }),
	get('GET /api/subscriptions bearer', LIST, { bearer: true }),
	get('GET /api/subscriptions anonymous', LIST, { as: 'anonymous' }),
	get('GET /api/subscriptions revoked', LIST, { as: 'revoked' }),
	get('GET /api/subscriptions revoked bearer', LIST, { as: 'revoked', bearer: true }),
	get('GET /api/subscriptions garbage bearer', LIST, { as: 'garbage' }),
	get('GET /api/subscriptions Invidious token', LIST, { as: 'invidious' }),
	get('GET /api/subscriptions no gzip', LIST, { headers: { 'accept-encoding': null } }),
	get('GET /api/subscriptions?x=1', `${LIST}?x=1`),
	get('GET /api/subscriptions/ (trailing slash)', `${LIST}/`),
	verb('HEAD')('HEAD /api/subscriptions', LIST),
	post('POST /api/subscriptions (no such method)', LIST),
	get('GET /api/subscriptions refresh cookie only', LIST, {
		as: 'anonymous',
		headers: { cookie: 'rt=not-a-refresh-token' },
	}),
	get('GET /api/subscriptions behind a proxy', LIST, {
		headers: { 'x-forwarded-for': '203.0.113.9' },
	}),
]

const SUBSCRIBED = channel(RENAMED)

const UNKNOWN_CHANNEL = 'UCuAXFkgsw1L7xaCfnd5JJOw'

const unsubscribe: Step[] = [
	del('DELETE a subscription', at(SUBSCRIBED)),
	del('DELETE a subscription again', at(SUBSCRIBED)),
	del('DELETE the last subscription by name', at(channel(RENAMED + 9))),
	del('DELETE one of the twins', at(channel(200))),
	del('DELETE a channel nobody knows', at(UNKNOWN_CHANNEL)),
	del('DELETE as bob, not subscribed', at(channel(0)), { as: 'bob' }),
	del('DELETE as bob', at(channel(RENAMED + 12)), { as: 'bob' }),
	del('DELETE with a body', at(channel(RENAMED + 13)), { json: { ignored: true } }),
	del('DELETE a bad id', at('not-a-channel')),
	del('DELETE a video id', at('perf0000000')),
	del('DELETE a 25-character id', at(`${channel(1)}0`)),
	del('DELETE an encoded id', at(`%55C${'0'.repeat(20)}14`)),
	del('DELETE with no id (trailing slash)', `${LIST}/`),
	...refusals('DELETE', { method: 'DELETE', path: at(channel(RENAMED + 14)) }),
	del('DELETE as the admin', at(channel(RENAMED + 15)), { as: 'admin' }),
]

/** Every valid PUT needs YouTube (refused here), so Bun answers it in both stacks. */
const subscribe: Step[] = [
	put('PUT a subscribed channel', at(channel(5))),
	put('PUT the unsubscribed one', at(SUBSCRIBED)),
	put('PUT a channel nobody knows', at(UNKNOWN_CHANNEL)),
	put('PUT a bad id', at('not-a-channel')),
	put('PUT a video id', at('perf0000000')),
	put('PUT a bad id with a body', at('UC-short'), { json: { x: 1 } }),
	...refusals('PUT', { method: 'PUT', path: at(channel(6)) }),
]

const CLICK = '/api/feed/click'

/** `navigator.sendBeacon` sends a string as `text/plain;charset=UTF-8`. */
function beacon(name: string, text: string): Step {
	return post(name, CLICK, {
		text,
		headers: { 'content-type': 'text/plain;charset=UTF-8' },
	})
}

/** A body of exactly `bytes` bytes that names UNSHOWN. */
function sized(bytes: number): string {
	const head = `{"videoId":"${UNSHOWN}","p":"`

	return `${head}${'x'.repeat(bytes - head.length - 2)}"}`
}

/** 128 nested arrays in 256 bytes: past `serde_json`'s nesting limit, fine for `JSON.parse`. */
const deep = `${'['.repeat(128)}${']'.repeat(128)}`

const click: Step[] = [
	// Three unclicked impressions of CLICKED, newest first, then none left
	post('POST click', CLICK, { json: { videoId: CLICKED } }),
	beacon('POST click as a beacon', JSON.stringify({ videoId: CLICKED })),
	post('POST click, extra keys', CLICK, { json: { videoId: CLICKED, x: [1] } }),
	post('POST click, none left', CLICK, { json: { videoId: CLICKED } }),
	post('POST click, never shown', CLICK, { json: { videoId: UNSHOWN } }),
	post('POST click as bob', CLICK, { json: { videoId: BOB_CLICKED }, as: 'bob' }),
	post('POST click on bob’s impression', CLICK, { json: { videoId: BOB_CLICKED } }),
	// The body: JSON.parse, then arktype's messages
	beacon('POST click, empty body', ''),
	beacon('POST click, not JSON', '{videoId:1}'),
	beacon('POST click, trailing comma', `{"videoId":"${UNSHOWN}",}`),
	beacon('POST click, null', 'null'),
	beacon('POST click, an array', `[{"videoId":"${UNSHOWN}"}]`),
	beacon('POST click, a string', '"x"'),
	beacon('POST click, a number', '42'),
	beacon('POST click, an infinity', '-1e400'),
	beacon('POST click, no videoId', '{"video":"x"}'),
	beacon('POST click, videoId a number', '{"videoId":7}'),
	beacon('POST click, videoId infinite', '{"videoId":1e999}'),
	beacon('POST click, videoId null', '{"videoId":null}'),
	beacon('POST click, videoId an object', '{"videoId":{"id":"x"}}'),
	beacon('POST click, videoId repeated', `{"videoId":7,"videoId":"${UNSHOWN}"}`),
	beacon('POST click, videoId escaped', String.raw`{"videoId":"perf0000120"}`),
	beacon('POST click, a lone surrogate', String.raw`{"videoId":"\ud800"}`),
	beacon('POST click, an infinity elsewhere', `{"videoId":"${UNSHOWN}","n":1e400}`),
	beacon('POST click, a lone surrogate elsewhere', String.raw`{"videoId":"x","n":"\udfff"}`),
	beacon('POST click, arrays 128 deep', deep),
	beacon('POST click, 124 deep beside', `{"n":${deep.slice(4, -4)}}`),
	beacon('POST click, a BOM', `﻿{"videoId":"${UNSHOWN}"}`),
	beacon('POST click, invalid video id', '{"videoId":"too-short"}'),
	beacon('POST click, a channel id', `{"videoId":"${channel(1)}"}`),
	beacon('POST click, 256 bytes', sized(256)),
	beacon('POST click, 257 bytes', sized(257)),
	beacon('POST click, a big bad body', 'x'.repeat(5000)),
	post('POST click, JSON content type', CLICK, {
		text: `{"videoId":"${UNSHOWN}"}`,
		headers: { 'content-type': 'application/json' },
	}),
	get('GET /api/feed/click (no such method)', CLICK),
	post('POST /api/feed/click/ (trailing slash)', `${CLICK}/`, {
		json: { videoId: UNSHOWN },
	}),
	...refusals('POST click', { method: 'POST', path: CLICK, json: { videoId: UNSHOWN } }),
]

export const script: Script = {
	area: 'api:subscriptions',
	setup,
	steps: [
		...list,
		...subscribe,
		...unsubscribe,
		...reads('after unsubscribing'),
		put('PUT the unsubscribed one again', at(SUBSCRIBED)),
		...reads('after the PUTs'),
		...click,
	],
}
