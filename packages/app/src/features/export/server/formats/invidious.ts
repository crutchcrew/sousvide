import { invidiousJson, type InvidiousReader } from '../invidious-json'
import { streamParts } from '../stream'
import { fileDate, type ExportFile, type ExportRequest } from '../writer'

/*
 * What `src/invidious/user/imports.cr` takes. A playlist over the instance's limit ends the whole
 * import; 500 is the default. Titles are cut at 150 bytes there, inside a character if it falls so.
 * There are no `preferences`: even empty ones reset the user's own.
 */
const INVIDIOUS: InvidiousReader = {
	first: 'oldest',
	maxVideos: 500,
	maxTitle: 150,
	sizeOf: (character) => new TextEncoder().encode(character).length,
	emptyPreferences: false,
	details: true,
}

export function writeInvidious(request: ExportRequest): ExportFile {
	return {
		stream: streamParts(invidiousJson(request, INVIDIOUS)),
		fileName: `invidious-export-${fileDate(request.now)}.json`,
		contentType: 'application/json',
	}
}
