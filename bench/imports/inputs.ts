/*
 * The differential's single-file inputs (./differential.ts): the shapes of the TS specs, odd and
 * broken inputs, in the order they draw from the corpus generator.
 */
import {
	opml,
	playlistCsv,
	subscriptionsCsv,
	videoId,
	watchHistoryJson,
} from '../lib/imports-fixtures'

/** One input: its file name (the parsers see it) and its bytes. */
export type Case = [name: string, bytes: Uint8Array | string]

export const CHANNEL = 'UCBJycsmduvYEL83R_U4JriQ'

/** A watch-history entry, with the fields a case may set to something odd. */
interface Watched {
	header: string
	title: string
	titleUrl: string
	time: string
	subtitles?: string
}

function watched(next: () => number, title: string, odd: Partial<Watched> = {}): Watched {
	return {
		header: 'YouTube',
		title,
		titleUrl: `https://www.youtube.com/watch?v=${videoId(next)}`,
		time: '2024-03-01T12:00:00.000Z',
		...odd,
	}
}

function subscriptionCases(next: () => number): Case[] {
	return [
		['subscriptions.csv', subscriptionsCsv(next, 20)],
		[
			'subs-bom-crlf.csv',
			`﻿Channel ID,Channel URL,Channel title\r\n${CHANNEL},u,"A, ""b"""\r\n\r\nbad,u,x\r\n`,
		],
		[
			'subs-translated.csv',
			`Идентификатор канала,URL канала,Название канала\n${CHANNEL},http://www.youtube.com/channel/${CHANNEL},Канал\nnot-a-channel,x,Broken\n`,
		],
		['subs-channels-csv.csv', `Идентификатор канала,Название канала\n${CHANNEL},Мой канал`],
		['subs-empty.csv', ''],
		['subs-header-only.csv', 'Channel ID,Channel URL,Channel title\n'],
		['subs-unclosed-quote.csv', `Channel ID,Channel URL,Channel title\n"${CHANNEL},u,x\n`],
		['subs-wide.csv', `${Array.from({ length: 70 }, (_, index) => `c${index}`).join(',')}\n`],
		['subs-dup-columns.csv', `Channel ID,Channel ID,Channel title\nbad,${CHANNEL},  spaced  \n`],
		['subs-short-row.csv', `Channel ID,Channel URL,Channel title\n${CHANNEL}\n`],
		[
			'subs-wide-rows.csv',
			`Channel ID,Channel URL,Channel title\n${CHANNEL},u,${'x,'.repeat(500)}\n,,,,,,\n ${CHANNEL} ,, t ,,\n`,
		],
	]
}

function playlistCases(next: () => number): Case[] {
	return [
		['Watch later-videos.csv', playlistCsv(next, 5)],
		['Liked videos-videos.csv', playlistCsv(next, 3)],
		[
			'Cooking-videos.csv',
			'Video ID,Playlist video creation timestamp\nabcdefghijk,2026-10-01T10:00:00+00:00\nshort,2026-10-01T10:00:00+00:00\nbcdefghijkl,\n',
		],
		[
			'Музыка-видео.csv',
			'Идентификатор видео,Временная метка создания видео из плейлиста\ndQw4w9WgXcQ,2023-05-01T10:00:00+00:00\nshort,2023-05-01T10:00:00+00:00\n',
		],
		[
			'playlists.csv',
			'Playlist ID,Add new videos to top,Playlist title (original)\nPLx,False,Mine\n',
		],
		[
			'odd-dates-videos.csv',
			[
				'Video ID,Playlist video creation timestamp',
				'abcdefghijk,2026-02-30 10:00:00',
				'bcdefghijkl,12.05.2020',
				'cdefghijklm,10:00 2026-10-01',
				'defghijklmn,Tue, 01 Oct 2024 10:00:00 GMT',
				'efghijklmno,2024-10-01T10:00:00.123456Z',
				'fghijklmnop,not a date',
				'ghijklmnopq,+275760-09-13T00:00:00Z',
				'hijklmnopqr,1970-01-01T00:00:00Z',
			].join('\n'),
		],
		['no-videos-column.csv', 'Foo,Bar\n1,2\n'],
	]
}

function historyCases(next: () => number): Case[] {
	return [
		['watch-history.json', watchHistoryJson(next, 200)],
		[
			'history-translated.json',
			JSON.stringify([
				watched(next, 'Вы посмотрели Never Gonna Give You Up'),
				watched(next, 'Вы посмотрели Watched by many'),
				watched(next, 'Watched English too'),
			]),
		],
		[
			'history-odd.json',
			JSON.stringify([
				watched(next, 'Watched x', { subtitles: 'not a list' }),
				watched(next, 'Watched y', { time: 'nope' }),
				{
					header: 'YouTube',
					title: 'Watched z',
					titleUrl: 'https://www.youtube.com/watch?v=short',
				},
				watched(next, 'Watched w', { titleUrl: 'https://youtu.be/abcdefghijk' }),
				1,
				null,
				[],
				'x',
				watched(next, String.raw`Watched ] } [ { "quoted" \ é 😀`),
			]),
		],
		['history-bom.json', `﻿${JSON.stringify([watched(next, 'Watched a')])}`],
		['history-trailing-comma.json', '[{"a":1},]'],
		['history-double-comma.json', '[1,,2]'],
		['history-empty-elt.json', '[,]'],
		['history-not-array.json', '{"a":[]}'],
		['history-unclosed.json', '[{"header":"YouTube"'],
		['history-garbage-after.json', '[] trailing'],
		['history-deep.json', `[${'['.repeat(5000)}${']'.repeat(5000)}]`],
		[
			'history-surrogate.json',
			String.raw`[{"header":"YouTube","title":"Watched \ud800 lone","titleUrl":"https://www.youtube.com/watch?v=abcdefghijk","time":"2024-03-01T12:00:00Z"}]`,
		],
		['history-big-number.json', '[1e400, -0, 0.1, 123456789012345678901234567890]'],
		['history-html.html', '<html><body>Watched</body></html>'],
	]
}

/** Invidious, NewPipe and FreeTube exports. */
function exportCases(): Case[] {
	return [
		[
			'invidious.json',
			JSON.stringify({
				subscriptions: [CHANNEL, 'bad'],
				playlists: [
					{ title: 'Import fixture', videos: ['abcdefghijk', 'bcdefghijkl', 'x'] },
					{ title: '' },
				],
				watch_history: ['lmnopqrstuv', 'mnopqrstuvw', 'bad'],
			}),
		],
		[
			'newpipe-subs.json',
			JSON.stringify({
				app_version: '0.27',
				app_version_int: 1,
				subscriptions: [
					{ service_id: 0, url: `https://www.youtube.com/channel/${CHANNEL}`, name: 'Chan' },
					{ service_id: 1, url: 'https://soundcloud.com/x', name: 'Sc' },
					{ service_id: 0, url: 'https://www.youtube.com/channel/bad', name: '' },
				],
			}),
		],
		[
			'freetube-profiles.db',
			[
				JSON.stringify({ name: 'Other', subscriptions: [{ id: `UC${'b'.repeat(22)}` }] }),
				JSON.stringify({
					name: 'All Channels',
					subscriptions: [{ id: CHANNEL, name: 'Channel' }, { id: 'bad' }],
				}),
			].join('\n'),
		],
		[
			'freetube-union.db',
			[
				JSON.stringify({ subscriptions: [{ id: CHANNEL }] }),
				JSON.stringify({ subscriptions: [{ id: CHANNEL, name: 'x' }] }),
				'invalid row',
			].join('\n'),
		],
		[
			'freetube-playlists.db',
			JSON.stringify({
				playlistName: 'Music',
				videos: [
					{ videoId: 'abcdefghijk', timeAdded: 1000 },
					{ videoId: 'bad' },
					{ videoId: 'bcdefghijkl', timeAdded: 1.5 },
					{ videoId: 'cdefghijklm', timeAdded: '2024-01-01' },
				],
			}),
		],
		[
			'freetube-history.db',
			[
				JSON.stringify({
					videoId: 'abcdefghijk',
					timeWatched: 10,
					title: 'T',
					author: 'A',
					authorId: CHANNEL,
				}),
				JSON.stringify({ videoId: 'abcdefghijk', timeWatched: 100 }),
				'{"videoId":"bad"}',
				'nope',
			].join('\n'),
		],
	]
}

/** OPML exports, then inputs no parser takes. */
function opmlCases(next: () => number): Case[] {
	return [
		['opml.xml', opml(next, 30)],
		[
			'opml-nested.xml',
			`<opml version="2.0"><body><outline text="Folder"><outline text="A &amp; B" xmlUrl="https://www.youtube.com/feeds/videos.xml?channel_id=${CHANNEL}"/><outline xmlUrl="https://www.youtube.com/feeds/videos.xml?channel_id=bad"/></outline></body></opml>`,
		],
		[
			'opml-attrs.xml',
			`<opml><body><outline title="  &lt;t&gt; &#65;  " text='x' xmlUrl="  https://www.youtube.com/channel/${CHANNEL}  "/><outline xmlUrl="https://www.youtube.com/feeds/videos.xml?channel_id=${CHANNEL}" xmlUrl="dup"/></body></opml>`,
		],
		['opml-unclosed.xml', '<opml><body>'],
		['opml-rss.xml', '<rss/>'],
		['opml-doctype.xml', '<!DOCTYPE opml [<!ENTITY x "unsafe">]><opml><body/></opml>'],
		[
			'opml-deep-99.xml',
			`<opml><body>${'<outline>'.repeat(99)}${'</outline>'.repeat(99)}</body></opml>`,
		],
		[
			'opml-deep-100.xml',
			`<opml><body>${'<outline>'.repeat(100)}${'</outline>'.repeat(100)}</body></opml>`,
		],
		['opml-proto.xml', '<opml><body><__proto__/></body></opml>'],
		[
			'opml-pi-comment.xml',
			`<?xml version="1.0"?><!-- c --><opml><![CDATA[x]]><body><outline xmlUrl="https://www.youtube.com/channel/${CHANNEL}" text="t"/></body></opml>`,
		],
		['opml-bad-name.xml', '<opml><1body/></opml>'],
		['empty.txt', ''],
		['text.txt', 'hello world'],
		['json-number.json', '42'],
		['json-null.json', 'null'],
		['binary.bin', new Uint8Array([0, 159, 146, 150, 255, 1, 2, 3])],
	]
}

/** Every single-file input, drawing from `next` in this order. */
export function inputs(next: () => number): Case[] {
	return [
		...subscriptionCases(next),
		...playlistCases(next),
		...historyCases(next),
		...exportCases(),
		...opmlCases(next),
	]
}
