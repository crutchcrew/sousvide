import type { DocumentFormat } from '../video-document-types'
import type { adaptiveFormatContract, formatStreamContract } from './contracts/video'
import { itagMetadata } from './itag-metadata'
import { videoplaybackUrl } from './media-urls'

export interface VideoUrlOptions {
	origin: string
	now: number
	userId?: string
}

function common(format: DocumentFormat, options: FormatOptions): typeof formatStreamContract.infer {
	const value: typeof formatStreamContract.infer = {
		url: videoplaybackUrl(options.origin, {
			upstreamUrl: format.url,
			videoId: options.videoId,
			userId: options.userId,
			now: options.now,
		}),
		itag: String(format.itag),
		type: format.mimeType,
		quality: format.quality ?? '',
	}

	if (format.bitrate !== undefined) {
		value.bitrate = String(format.bitrate)
	}

	if (format.mimeType.startsWith('video/')) {
		if (format.fps !== undefined) {
			value.fps = format.fps
		}

		if (format.width !== undefined && format.height !== undefined) {
			value.size = `${format.width}x${format.height}`
			value.resolution = `${format.height}p`
			value.qualityLabel = `${Math.min(format.width, format.height)}p${(format.fps ?? 0) > 30 ? format.fps : ''}`
		}
	}

	const metadata = itagMetadata.get(format.itag)

	if (metadata) {
		value.container = metadata.container
		value.encoding = metadata.encoding
	}

	return value
}

export interface FormatOptions extends VideoUrlOptions {
	videoId: string
}

export function formatStream(
	format: DocumentFormat,
	options: FormatOptions,
): typeof formatStreamContract.infer {
	return common(format, options)
}

export function adaptiveFormat(
	format: DocumentFormat,
	options: FormatOptions,
): typeof adaptiveFormatContract.infer {
	const { quality: _quality, ...base } = common(format, options)

	const value: typeof adaptiveFormatContract.infer = {
		...base,
		clen: format.contentLength ?? '-1',
		lmt: format.lastModified ?? `${options.now * 1000}000`,
		projectionType: format.projectionType ?? 'RECTANGULAR',
	}

	if (format.initRange) {
		value.init = `${format.initRange.start}-${format.initRange.end}`
	}

	if (format.indexRange) {
		value.index = `${format.indexRange.start}-${format.indexRange.end}`
	}

	if (format.targetDurationSec !== undefined) {
		value.targetDurationSec = format.targetDurationSec
	}

	if (format.maxDvrDurationSec !== undefined) {
		value.maxDvrDurationSec = format.maxDvrDurationSec
	}

	if (format.audioQuality !== undefined) {
		value.audioQuality = format.audioQuality
	}

	if (format.audioSampleRate !== undefined) {
		value.audioSampleRate = Math.trunc(Number(format.audioSampleRate))
	}

	if (format.audioChannels !== undefined) {
		value.audioChannels = format.audioChannels
	}

	if (format.colorInfo !== undefined) {
		value.colorInfo = format.colorInfo
	}

	if (format.captionTrack !== undefined) {
		value.captionTrack = format.captionTrack
	}

	return value
}
