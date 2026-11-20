import { YT, type ApiResponse, type Innertube } from 'youtubei.js'

import { playbackInnertube } from './innertube'

type DashOptions = NonNullable<Parameters<YT.VideoInfo['toDash']>[0]>

interface DirectMpdOptions {
	transform?: DashOptions['url_transformer']
	filterOtf?: boolean
	includeCaptions?: boolean
	innertube?: Innertube
}

export function directMpdOptions(options: DirectMpdOptions): DashOptions {
	const result: DashOptions = {
		manifest_options: { is_sabr: false, captions_format: 'vtt', include_thumbnails: false },
	}

	if (options.includeCaptions === false && result.manifest_options) {
		delete result.manifest_options.captions_format
	}

	if (options.transform) {
		result.url_transformer = options.transform
	}

	/* OTF probes add rn/sq after transformation, outside the signed URL's claims. */
	if (options.filterOtf === true) {
		result.format_filter = (format) => !format.is_type_otf
	}

	return result
}

export async function buildDirectMpd(
	response: ApiResponse,
	options: DirectMpdOptions = {},
): Promise<string> {
	const innertube = options.innertube ?? (await playbackInnertube())

	const info = new YT.VideoInfo(
		[response],
		innertube.actions,
		crypto.randomUUID().replaceAll('-', '').slice(0, 12),
	)

	return info.toDash(directMpdOptions(options))
}
