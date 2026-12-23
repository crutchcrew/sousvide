import { streamParts } from '../stream'
import { fileDate, type ExportFile, type ExportRequest } from '../writer'
import { zipParts, type ZipEntry } from '../zip'
import { subscriptionsJson } from './newpipe-subscriptions'
import { plainPlaylists } from './plain-playlists'

/** What fits in the name column of Piped's database: 200 characters, an emoji counting as one. */
const NAME = /^.{0,200}/su

function pipedName(title: string): string {
	return NAME.exec(title.trim())?.[0] ?? ''
}

/**
 * The file Piped's own export writes. It takes a video's id from the end of the URL, so nothing may
 * follow it.
 */
function* playlistsJson(request: ExportRequest): Generator<string, undefined> {
	yield '{"format":"Piped","version":1,"playlists":['

	let separator = '\n'

	for (const { title, videos } of plainPlaylists(request)) {
		// An empty playlist stops Piped's import, and with it those that follow.
		if (videos.length > 0) {
			const playlist = {
				name: pipedName(title),
				type: 'playlist',
				visibility: 'private',
				videos: videos.map(({ videoId }) => `https://youtube.com/watch?v=${videoId}`),
			}

			yield separator + JSON.stringify(playlist)
			separator = ',\n'
		}
	}

	yield ']}\n'
}

/** The files under the names Piped gives them, without one for what wasn't chosen. */
function* entries(request: ExportRequest): Generator<ZipEntry, undefined> {
	const { userId, sections } = request

	if (sections.has('subscriptions')) {
		yield { name: 'subscriptions', suffix: '.json', content: subscriptionsJson(userId) }
	}

	if (sections.has('playlists') || sections.has('watchLater') || sections.has('liked')) {
		yield { name: 'playlists', suffix: '.json', content: playlistsJson(request) }
	}
}

/** The user's subscriptions and playlists as the two files Piped imports, in a ZIP to unpack. */
export function writePiped(request: ExportRequest): ExportFile {
	return {
		stream: streamParts(zipParts(entries(request), request.now)),
		fileName: `piped-export-${fileDate(request.now)}.zip`,
		contentType: 'application/zip',
	}
}
