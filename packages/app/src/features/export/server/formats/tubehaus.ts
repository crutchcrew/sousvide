import { invidiousJson, type InvidiousReader } from '../invidious-json'
import { streamParts } from '../stream'
import { fileDate, type ExportFile, type ExportRequest } from '../writer'

/*
 * TubeHaus reads Invidious JSON as its own "Invidious" export writes it: the newest watch first,
 * empty `preferences`, by which our import tells the two apart, and every playlist private and without
 * a description. It cuts a playlist at 5,000 videos and a title at 150 characters
 * (`server/parts/import_export.py`).
 */
const TUBEHAUS: InvidiousReader = {
	first: 'newest',
	maxVideos: 5000,
	maxTitle: 150,
	// Python counts code points, of which there are never more.
	sizeOf: ({ length }) => length,
	emptyPreferences: true,
	details: false,
}

export function writeTubeHaus(request: ExportRequest): ExportFile {
	return {
		stream: streamParts(invidiousJson(request, TUBEHAUS)),
		fileName: `tubehaus-export-${fileDate(request.now)}.json`,
		contentType: 'application/json',
	}
}
