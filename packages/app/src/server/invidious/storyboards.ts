/* Port of videos/storyboard.cr and routes/api/v1/videos.cr at UPSTREAM.sha (57cc097). */
import type { VideoDocument } from '../video-document-types'
import type { storyboardContract } from './contracts/video'
import { storyboardUrl } from './media-urls'

export interface Storyboard {
	url: string
	width: number
	height: number
	count: number
	interval: number
	rows: number
	columns: number
	imagesCount: number
}

export function parseStoryboards(
	doc: Pick<VideoDocument, 'storyboardSpec' | 'liveStoryboardSpec' | 'lengthSeconds'>,
): Storyboard[] {
	if (doc.liveStoryboardSpec) {
		return [
			{
				url: doc.liveStoryboardSpec.split('#')[0] ?? '',
				width: 106,
				height: 60,
				count: -1,
				interval: 5000,
				rows: 3,
				columns: 3,
				imagesCount: -1,
			},
		]
	}

	if (!doc.storyboardSpec) {
		return []
	}

	const [base = '', ...levels] = doc.storyboardSpec.split('|')

	if (!URL.canParse(base)) {
		return []
	}

	return levels.flatMap((level, index) => {
		const [w, h, c, cols, r, ms, name = '', sigh = ''] = level.split('#')
		const [width, height, count, columns, rows, interval] = [w, h, c, cols, r, ms].map(Number)

		if (![width, height, count, columns, rows].every((n) => Number.isSafeInteger(n) && n > 0)) {
			return []
		}

		const url = new URL(base.replace('$L', String(index)).replace('$N', name))
		url.searchParams.set('sigh', sigh)

		return [
			{
				url: url.href,
				width,
				height,
				count,
				columns,
				rows,
				interval: interval || Math.floor((doc.lengthSeconds / count) * 1000),
				imagesCount: Math.ceil(count / (columns * rows)),
			},
		]
	})
}

export function storyboardItems(
	doc: VideoDocument,
	origin: string,
	now?: number,
): (typeof storyboardContract.infer)[] {
	return parseStoryboards(doc).map((sb) => ({
		url: `/api/v1/storyboards/${doc.videoId}?width=${sb.width}&height=${sb.height}`,
		templateUrl: storyboardUrl(origin, sb.url, now),
		width: sb.width,
		height: sb.height,
		count: sb.count,
		interval: sb.interval,
		storyboardWidth: sb.columns,
		storyboardHeight: sb.rows,
		storyboardCount: sb.imagesCount,
	}))
}

function timestamp(ms: number): string {
	return `${Math.floor(ms / 3_600_000)
		.toString()
		.padStart(2, '0')}:${Math.floor((ms / 60_000) % 60)
		.toString()
		.padStart(2, '0')}:${Math.floor((ms / 1000) % 60)
		.toString()
		.padStart(2, '0')}.${Math.floor(ms % 1000)
		.toString()
		.padStart(3, '0')}`
}

export function storyboardVtt(sb: Storyboard, origin: string, now?: number): string {
	const cues = ['WEBVTT', '']
	const count = Math.max(0, sb.imagesCount) * sb.rows * sb.columns

	for (let i = 0; i < count; i += 1) {
		const image = Math.floor(i / (sb.rows * sb.columns))
		const x = (i % sb.columns) * sb.width
		const y = (Math.floor(i / sb.columns) % sb.rows) * sb.height
		const url = storyboardUrl(origin, sb.url.replace('$M', String(image)), now)
		cues.push(
			`${timestamp(i * sb.interval)} --> ${timestamp((i + 1) * sb.interval)}`,
			`${url}#xywh=${x},${y},${sb.width - 2},${sb.height}`,
			'',
		)
	}

	return cues.join('\n')
}
