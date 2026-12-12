/*
 * `api:imports`: `/api/imports/**`. Every kind (multipart subscriptions and playlists; raw history,
 * file, takeout and auto uploads), the preview, the status and its cancel: what each saves (the
 * databases are compared after the run), the NDJSON answer with the feed warm-up (every upstream
 * is a refused connection, so the warm-up fails fast and alike), upload and format errors, the body
 * caps, auth and CSRF failures. The uploads and the helpers that send them are in ./imports-inputs.ts.
 */
import { opml, playlistCsv, strToU8, watchHistoryJson, zipSync } from '../../lib/imports-fixtures'
import type { Script } from '../lib/script'
import {
	BOUNDARY,
	cooking,
	freeTubeHistory,
	htmlHistory,
	invidious,
	MULTIPART,
	multipart,
	newPipe,
	next,
	oddHistory,
	otherHistory,
	playlistSetup,
	post,
	SEEDED_CHANNEL,
	subscriptions,
	takeout,
	takeoutNoSubscriptions,
	translated,
	upload,
	withoutCsrf,
} from './imports-inputs'

export const script: Script = {
	area: 'api:imports',
	setup: playlistSetup,
	steps: [
		{ name: 'GET status, nothing running', path: '/api/imports/status' },
		{ name: 'GET status anonymous', path: '/api/imports/status', as: 'anonymous' },
		{ name: 'GET status bearer', path: '/api/imports/status', bearer: true },
		{ name: 'GET status Invidious token', path: '/api/imports/status', as: 'invidious' },
		{ name: 'DELETE status', method: 'DELETE', path: '/api/imports/status' },
		{
			name: 'DELETE status anonymous',
			method: 'DELETE',
			path: '/api/imports/status',
			as: 'anonymous',
		},
		{
			name: 'DELETE status cross-site',
			method: 'DELETE',
			path: '/api/imports/status',
			...withoutCsrf,
		},
		{ name: 'POST status (no such method)', method: 'POST', path: '/api/imports/status' },
		{ name: 'PUT status (no such method)', method: 'PUT', path: '/api/imports/status' },
		{ name: 'GET preview (no such method)', path: '/api/imports/preview' },
		{ name: 'GET a kind (no such method)', path: '/api/imports/subscriptions' },
		{ name: 'POST an unknown kind', method: 'POST', path: '/api/imports/everything', text: 'x' },
		{
			name: 'POST an unknown kind anonymous',
			method: 'POST',
			path: '/api/imports/everything',
			as: 'anonymous',
		},
		{ name: 'POST /api/imports', method: 'POST', path: '/api/imports', text: 'x' },
		{
			name: 'POST /api/imports/subscriptions/x',
			method: 'POST',
			path: '/api/imports/subscriptions/x',
			text: 'x',
		},

		// Subscriptions: multipart, one file
		upload('subscriptions', 'subscriptions', [
			{ filename: 'subscriptions.csv', content: subscriptions },
		]),
		upload('subscriptions again', 'subscriptions', [
			{ filename: 'subscriptions.csv', content: subscriptions },
		]),
		upload('subscriptions translated', 'subscriptions', [
			{ filename: 'подписки.csv', content: translated },
		]),
		upload('subscriptions as bob', 'subscriptions', {
			parts: [{ content: subscriptions }],
			as: 'bob',
		}),
		upload('subscriptions bearer, no Origin', 'subscriptions', {
			parts: [{ content: translated }],
			bearer: true,
			headers: { origin: null },
		}),
		upload('subscriptions anonymous', 'subscriptions', {
			parts: [{ content: subscriptions }],
			as: 'anonymous',
		}),
		upload('subscriptions revoked', 'subscriptions', {
			parts: [{ content: subscriptions }],
			as: 'revoked',
		}),
		upload('subscriptions cross-site', 'subscriptions', {
			parts: [{ content: subscriptions }],
			...withoutCsrf,
		}),
		upload('subscriptions without Origin', 'subscriptions', {
			parts: [{ content: subscriptions }],
			headers: { origin: null },
		}),
		upload('subscriptions, a channels CSV', 'subscriptions', [
			{ content: `Идентификатор канала,Название канала\n${SEEDED_CHANNEL},Мой канал` },
		]),
		upload('subscriptions, empty file', 'subscriptions', [{ content: '' }]),
		upload('subscriptions, too many columns', 'subscriptions', [
			{ content: `${Array.from({ length: 70 }, (_, index) => `c${index}`).join(',')}\n` },
		]),
		upload('subscriptions, two files', 'subscriptions', [
			{ content: subscriptions },
			{ content: translated },
		]),
		upload('subscriptions, no files', 'subscriptions', [{ name: 'other', content: subscriptions }]),
		upload('subscriptions, a string field', 'subscriptions', [
			{ filename: null, content: subscriptions },
		]),
		upload('subscriptions, empty filename', 'subscriptions', [
			{ filename: '', content: translated },
		]),
		upload('subscriptions, quoted name', 'subscriptions', [
			{ filename: String.raw`a\"b.csv`, content: translated },
		]),
		upload('subscriptions, too large a file', 'subscriptions', [
			{ filename: 'big.csv', content: new Uint8Array(5 * 1024 * 1024 + 1) },
		]),
		upload('subscriptions, too large a body', 'subscriptions', [
			{ filename: 'big.csv', content: new Uint8Array(5 * 1024 * 1024 + 64 * 1024 + 1) },
		]),
		post('subscriptions, not multipart', '/api/imports/subscriptions', {
			bytes: strToU8(subscriptions),
			headers: { 'content-type': 'text/csv' },
		}),
		post('subscriptions, no Content-Type', '/api/imports/subscriptions', {
			bytes: strToU8(subscriptions),
			headers: { 'content-type': null },
		}),
		post('subscriptions, urlencoded', '/api/imports/subscriptions', {
			bytes: strToU8('files=x'),
			headers: { 'content-type': 'application/x-www-form-urlencoded' },
		}),
		post('subscriptions, no boundary', '/api/imports/subscriptions', {
			bytes: multipart([{ content: translated }]),
			headers: { 'content-type': 'multipart/form-data' },
		}),
		post('subscriptions, quoted boundary', '/api/imports/subscriptions', {
			bytes: multipart([{ content: translated }]),
			headers: { 'content-type': `Multipart/Form-Data; boundary="${BOUNDARY}"` },
		}),
		post('subscriptions, no final boundary', '/api/imports/subscriptions', {
			bytes: multipart([{ content: translated }], { end: '' }),
			headers: { 'content-type': MULTIPART },
		}),
		post('subscriptions, empty body', '/api/imports/subscriptions', {
			bytes: new Uint8Array(),
			headers: { 'content-type': MULTIPART },
		}),
		post('subscriptions, LF line ends', '/api/imports/subscriptions', {
			bytes: strToU8(
				`--${BOUNDARY}\nContent-Disposition: form-data; name="files"; filename="a.csv"\n\n${translated}\n--${BOUNDARY}--\n`,
			),
			headers: { 'content-type': MULTIPART },
		}),

		// Playlists: multipart, many files
		upload('playlists', 'playlists', [
			{ filename: 'Cooking-videos.csv', content: cooking },
			{ filename: 'Watch later-videos.csv', content: playlistCsv(next, 3) },
			{ filename: 'Liked videos-videos.csv', content: playlistCsv(next, 2) },
			{ filename: 'playlists.csv', content: 'Playlist ID,Add new videos to top\nPLx,False\n' },
			{ filename: 'Broken-videos.csv', content: 'Foo,Bar\n1,2\n' },
			{
				filename: 'Музыка-видео.csv',
				content:
					'Идентификатор видео,Временная метка создания видео из плейлиста\ndQw4w9WgXcQ,2023-05-01T10:00:00+00:00\nshort,x\n',
			},
		]),
		upload('playlists again, more videos', 'playlists', [
			{
				filename: 'Cooking-videos.csv',
				content: `${cooking}${playlistCsv(next, 3).split('\n').slice(1).join('\n')}`,
			},
		]),
		upload('playlists, only bad files', 'playlists', [
			{ filename: 'playlists.csv', content: 'Playlist ID\n' },
			{ filename: 'Broken-videos.csv', content: 'Foo\n1\n' },
		]),
		upload('playlists, a file without a name', 'playlists', [{ filename: '', content: cooking }]),
		upload(
			'playlists, 201 files',
			'playlists',
			Array.from({ length: 201 }, (_, index) => ({
				filename: `${index}-videos.csv`,
				content: 'x',
			})),
		),
		upload(
			'playlists, too large together',
			'playlists',
			Array.from({ length: 11 }, (_, index) => ({
				filename: `${index}-videos.csv`,
				content: new Uint8Array(5 * 1024 * 1024),
			})),
		),
		upload('playlists as bob', 'playlists', {
			parts: [{ filename: 'Music-videos.csv', content: cooking }],
			as: 'bob',
		}),

		// History: the watch-history.json as the body
		post('history', '/api/imports/history', strToU8(watchHistoryJson(next, 30))),
		post('history again', '/api/imports/history', strToU8(otherHistory)),
		post('history, odd JSON', '/api/imports/history', strToU8(oddHistory)),
		post('history, not an array', '/api/imports/history', strToU8('{"a":[]}')),
		post('history, broken JSON', '/api/imports/history', strToU8('[1,,2]')),
		post('history, empty', '/api/imports/history', new Uint8Array()),
		post('history cross-site', '/api/imports/history', { bytes: strToU8('[]'), ...withoutCsrf }),
		post('history anonymous', '/api/imports/history', { bytes: strToU8('[]'), as: 'anonymous' }),

		// File: another app's export
		post('file Invidious', '/api/imports/file', strToU8(invidious)),
		post('file FreeTube history', '/api/imports/file', strToU8(freeTubeHistory)),
		post('file OPML', '/api/imports/file', strToU8(opml(next, 4))),
		post('file NewPipe', '/api/imports/file', newPipe),
		post('file unrecognized', '/api/imports/file', strToU8('hello')),
		post('file, a doctype', '/api/imports/file', strToU8('<!DOCTYPE opml><opml><body/></opml>')),

		// Takeout: the archive
		post('takeout', '/api/imports/takeout', takeout),
		post('takeout again', '/api/imports/takeout', takeout),
		post('takeout, HTML history', '/api/imports/takeout', htmlHistory),
		post('takeout, not a ZIP', '/api/imports/takeout', strToU8('not a zip')),
		post(
			'takeout, no YouTube data',
			'/api/imports/takeout',
			zipSync({ 'Takeout/Drive/a.txt': strToU8('x') }),
		),
		post('takeout as bob', '/api/imports/takeout', { bytes: takeoutNoSubscriptions, as: 'bob' }),

		// Preview, then auto with the kinds chosen
		post('preview Takeout', '/api/imports/preview', takeout),
		post('preview Invidious', '/api/imports/preview', strToU8(invidious)),
		post('preview NewPipe', '/api/imports/preview', newPipe),
		post('preview HTML history', '/api/imports/preview', htmlHistory),
		post('preview unrecognized', '/api/imports/preview', strToU8('hello')),
		post('preview empty', '/api/imports/preview', new Uint8Array()),
		post('preview broken Takeout', '/api/imports/preview', takeout.slice(0, 400)),
		post(
			'preview no YouTube data',
			'/api/imports/preview',
			zipSync({ 'Takeout/Drive/a.txt': strToU8('x') }),
		),
		post('preview cross-site', '/api/imports/preview', {
			bytes: strToU8(invidious),
			...withoutCsrf,
		}),
		post('preview anonymous', '/api/imports/preview', {
			bytes: strToU8(invidious),
			as: 'anonymous',
		}),
		post('auto, nothing chosen', '/api/imports/auto', strToU8(invidious)),
		post('auto, empty choice', '/api/imports/auto?types=', strToU8(invidious)),
		post('auto, unknown kind', '/api/imports/auto?types=history,everything', strToU8(invidious)),
		post('auto history only', '/api/imports/auto?types=history', strToU8(invidious)),
		post(
			'auto everything',
			'/api/imports/auto?types=subscriptions,playlists,history',
			strToU8(invidious),
		),
		post(
			'auto, a kind not in the file',
			'/api/imports/auto?types=playlists',
			strToU8(freeTubeHistory),
		),
		post('auto Takeout playlists', '/api/imports/auto?types=playlists,playlists', {
			bytes: takeout,
			as: 'bob',
		}),
		post('auto unrecognized', '/api/imports/auto?types=history', strToU8('hello')),
		post('auto NewPipe', '/api/imports/auto?types=subscriptions,history', {
			bytes: newPipe,
			as: 'bob',
		}),

		{ name: 'GET status after the imports', path: '/api/imports/status' },
		{ name: 'DELETE status after the imports', method: 'DELETE', path: '/api/imports/status' },
		{ name: 'GET status as bob', path: '/api/imports/status', as: 'bob' },
	],
}
