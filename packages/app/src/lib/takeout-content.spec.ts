import { describe, expect, it } from 'bun:test'

import { takeoutKind } from './takeout-content'

const CHANNEL = `UC${'a'.repeat(22)}`

const OTHER_CHANNEL = `UC${'b'.repeat(22)}`

function history(...urls: string[]) {
	return JSON.stringify(
		urls.map((titleUrl) => ({ header: 'YouTube', titleUrl, time: '2026-10-01T10:00:00Z' })),
		null,
		2,
	)
}

describe('takeoutKind', () => {
	it.each([
		[
			'subscriptions',
			`Идентификатор канала,URL канала,Название канала\n${CHANNEL},http://www.youtube.com/channel/${CHANNEL},"Канал, первый"\n`,
		],
		[
			'playlist',
			'﻿Идентификатор видео,Временная метка создания видео из плейлиста\r\nabcdefghijk,2026-10-01T10:00:00+00:00\r\n',
		],
		['history', history('https://www.youtube.com/watch?v=abcdefghijk')],
	] as const)('recognizes %s by content under translated headers', (kind, head) => {
		expect(takeoutKind(head)).toBe(kind)
	})

	it.each([
		[
			'a channels/ CSV, which starts with the account’s own channel id',
			`Channel ID,Channel Title (Original),Channel Visibility\n${CHANNEL},Mine,Public\n`,
		],
		[
			'a channel id beside another channel’s URL',
			`Channel ID,Channel URL\n${CHANNEL},http://www.youtube.com/channel/${OTHER_CHANNEL}\n`,
		],
		[
			'comments.csv, which holds channel and video ids further in',
			`Comment ID,Channel ID,Comment Create Timestamp,Price,Video ID,Comment Text\nUgxabcdefghijklmnop,${CHANNEL},2026-10-01T10:00:00+00:00,0,abcdefghijk,hi\n`,
		],
		[
			'a video id and a timestamp among more columns',
			'Video ID,Added,Song Title\nabcdefghijk,2026-10-01T10:00:00+00:00,Song\n',
		],
		['the playlists index', 'Playlist ID,Playlist Title\nPLabc,Mix\n'],
		['a header without rows', 'Channel ID,Channel URL,Channel title\n'],
		[
			'the search history, the same entries linking to searches',
			history(
				'https://www.youtube.com/results?search_query=a',
				'https://www.youtube.com/results?search_query=b',
				'https://www.youtube.com/watch?v=abcdefghijk',
			),
		],
		[
			'a list that links to another site’s /watch',
			history('https://example.com/watch?v=abcdefghijk'),
		],
		['an Invidious export', '{"subscriptions":[],"watch_history":["abcdefghijk"]}'],
		['a JSON list of something else', '[{"name":"x","time":"y"}]'],
	])('takes nothing from %s', (_name, head) => {
		expect(takeoutKind(head)).toBeNull()
	})
})
