import { withoutAislistChannels, type AislistOptions } from './aislist'
import { cached, evictCached, recordYoutubeRequest } from './cache'
import { db as defaultDb } from './db'
import type { LibraryDb as Db } from './db/types'
import { probeHlsMaster } from './hls-probe'
import { HttpError } from './http'
import { guard } from './upstream'
import { getVideoInfo, type VideoInfo } from './video'
import { basicMetadata, liveMetadata, publishMetadata } from './video-document-metadata'
import { parseNext, rawText } from './video-document-next'
import type {
	DocumentFormat,
	JsonObject,
	PlayerResponse,
	RawFormat,
	VideoDocument,
} from './video-document-types'
import { classifyPlayability } from './video-playability'
import { primeWatchNext } from './watch-next'
import {
	isBotCheckReason,
	isVideoId,
	withTimeout,
	youtube,
	YOUTUBE_DEFAULT_TIMEOUT_MS,
} from './youtube'
import { onOneAddress } from './youtube-proxy-retry'
import { beginPlayback, onProxyRotation, requestProxyRotation } from './youtube-proxy-rotation'

export type { VideoDocument } from './video-document-types'

function formats(raw: RawFormat[]): DocumentFormat[] {
	return raw.flatMap((format) => {
		if ((format.url ?? '') === '' || !URL.canParse(format.url ?? '')) {
			return []
		}

		const url = new URL(format.url ?? '')

		return [
			{
				...format,
				url: format.url ?? '',
				host: url.hostname,
				id: url.searchParams.get('id') ?? '',
				sig: url.searchParams.get('sig') ?? url.searchParams.get('signature') ?? '',
				expire: Number(url.searchParams.get('expire')),
			},
		]
	})
}

function documentMedia(
	player: PlayerResponse,
	android: PlayerResponse | null,
): Pick<
	VideoDocument,
	'formatStreams' | 'captionTracks' | 'storyboardSpec' | 'liveStoryboardSpec' | 'hlsManifestUrl'
> {
	return {
		formatStreams: formats(android?.streamingData?.formats ?? []).filter(
			(format) => format.itag === 18,
		),
		captionTracks: (player.captions?.playerCaptionsTracklistRenderer?.captionTracks ?? []).map(
			(track) => ({
				baseUrl: track.baseUrl,
				languageCode: track.languageCode,
				name: rawText(track.name),
				kind: track.kind ?? '',
			}),
		),
		storyboardSpec: player.storyboards?.playerStoryboardSpecRenderer?.spec ?? '',
		liveStoryboardSpec: player.storyboards?.playerLiveStoryboardSpecRenderer?.spec ?? '',
		hlsManifestUrl: player.streamingData?.hlsManifestUrl ?? '',
	}
}

export function parseVideoDocument(
	player: PlayerResponse,
	next: JsonObject,
	android: PlayerResponse | null,
): VideoDocument {
	const playability = classifyPlayability(player)
	const playable = playability.status === 'ok'

	/* SABR-only and DRM videos have no direct formats; the native client plays them through /player. */
	const adaptiveFormats = playable ? formats(player.streamingData?.adaptiveFormats ?? []) : []
	const media = documentMedia(player, android)
	const direct = playable && (adaptiveFormats.length > 0 || liveMetadata(player).isUpcoming)

	const extra = parseNext(next)
	const description = player.videoDetails?.shortDescription ?? extra.nextDescription

	return {
		...basicMetadata(player),
		...publishMetadata(player),
		...liveMetadata(player),
		description,
		descriptionHtml: description
			.replaceAll('&', '&amp;')
			.replaceAll('<', '&lt;')
			.replaceAll('>', '&gt;')
			.replaceAll('\n', '<br>'),
		adaptiveFormats,
		...media,
		formatStreams: direct ? media.formatStreams : [],
		progressive: playable ? (media.formatStreams[0] ?? null) : null,
		/* A refused video has no stream worth offering; DRM keeps its manifest for the client to judge. */
		hlsManifestUrl: playable || playability.status === 'drm' ? media.hlsManifestUrl : '',
		playability,
		...extra,
		player,
	}
}

interface DocumentResponse {
	player?: PlayerResponse
	next?: JsonObject
}

type DocumentRequest = (path: string, client: string) => Promise<DocumentResponse>

async function requestVideo(
	videoId: string,
	path: string,
	client: string,
): Promise<DocumentResponse> {
	const innertube = await youtube()

	return guard('innertube-browse', async () => {
		recordYoutubeRequest()

		const response = await withTimeout(
			innertube.actions.execute(path, {
				videoId,
				client,
				contentCheckOk: true,
				racyCheckOk: true,
				parse: false,
			}),
			YOUTUBE_DEFAULT_TIMEOUT_MS,
		)

		// SAFETY: youtubei.js returns raw /player JSON. The optional VISIONOS fields are read by the document extractor; its public type covers WEB only.
		// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- VISIONOS raw fields extend the library's WEB response declaration.
		const player = response.data as PlayerResponse

		return path === '/player' ? { player } : { next: response.data }
	})
}

/*
 * The VISIONOS player response carries no microformat, so the publish date, category and live start
 * come from the video info the web watch page reads. A microformat value, when present, wins.
 */
function isoOrNull(ms: number | null): string | null {
	return ms !== null && Number.isFinite(ms) ? new Date(ms).toISOString() : null
}

function withVideoInfo(document: VideoDocument, info: VideoInfo | null): VideoDocument {
	if (info === null) {
		return document
	}

	const published = isoOrNull(info.publishedAt)

	return {
		...document,
		publishDate:
			document.publishDate === '' && published !== null ? published : document.publishDate,
		genre: document.genre === '' ? (info.genre ?? '') : document.genre,
		startedAt: info.isLive ? isoOrNull(info.startedAt) : null,
	}
}

const HLS_UNAVAILABLE_REASON = 'HLS playlists are not available for this video yet'

interface DocumentLoaders {
	probe?: typeof probeHlsMaster
	loadInfo?: (videoId: string) => Promise<VideoInfo | null>
}

/* An unavailable video has no info; the document keeps its empty values then. */
async function loadVideoInfo(videoId: string): Promise<VideoInfo | null> {
	const info = await getVideoInfo(videoId).catch(() => null)

	return info
}

/*
 * The client asked for the progressive itag 18 MP4, the one format the video document adds to the
 * VISIONOS response (which lists none). Measured 2026-11-14 on `7JOW7TTOGfI`, `aqz-KE-bpKQ` and
 * `dQw4w9WgXcQ`: googlevideo serves the ANDROID URL in full, an open-ended `Range: bytes=0-`
 * included, which is what AVPlayer sends. The ANDROID_VR URL asked for before answered 403 to any
 * range ending past the first 3.67 MiB of 40.6 (about a minute), or to every request, and a WEB PO
 * token in `pot` did not change that.
 */
const PROGRESSIVE_CLIENT = 'ANDROID'

export async function fetchVideoDocument(
	videoId: string,
	request: DocumentRequest = async (path, client) => {
		const response = await requestVideo(videoId, path, client)

		return response
	},
	{ probe = probeHlsMaster, loadInfo = loadVideoInfo }: DocumentLoaders = {},
): Promise<VideoDocument> {
	const visionos = request('/player', 'VISIONOS')

	/* Starts when the VISIONOS response is in, so a cold load pays the probe's latency, not the sum. */
	const probed = visionos.then(async ({ player }) => {
		const url = player?.streamingData?.hlsManifestUrl ?? ''

		const health = url === '' ? null : await probe(url)

		return health
	})

	const [player, next, android, health, info] = await Promise.all([
		visionos,
		request('/next', 'WEB'),
		withTimeout(request('/player', PROGRESSIVE_CLIENT), 800).catch(() => null),
		probed,
		loadInfo(videoId),
	])

	const document = withVideoInfo(
		parseVideoDocument(player.player ?? {}, next.next ?? {}, android?.player ?? null),
		info,
	)

	/* The chapters, the like count and the AI label are in the same response: nobody asks `/next` for them again. */
	if (next.next !== undefined) {
		primeWatchNext(videoId, next.next)
	}

	return document.hlsManifestUrl !== '' && health === 'dead'
		? {
				...document,
				hlsManifestUrl: '',
				playability: { ...document.playability, reason: HLS_UNAVAILABLE_REASON },
			}
		: document
}

/*
 * The bot check does not fail the document: it is a playability like any other refusal, and would
 * be cached as one. With a new address the document is asked for once more.
 */
export async function loadVideoDocument(
	videoId: string,
	fetchDocument: (videoId: string) => Promise<VideoDocument> = fetchVideoDocument,
): Promise<VideoDocument> {
	async function load(): Promise<VideoDocument> {
		return onOneAddress(async () => fetchDocument(videoId))
	}

	const document = await load()
	const { status, reason } = document.playability

	const renewed =
		status === 'login_required' &&
		isBotCheckReason(reason ?? undefined) &&
		(await requestProxyRotation(`document: ${reason}`))

	return renewed ? load() : document
}

// A document carries stream URLs, and those only work from the address that asked for them.
onProxyRotation(() => {
	evictCached('video:document:')
})

/*
 * The cached document keeps the full recommended list; channels on the AiSList are dropped on every
 * read, so a list update shows up without waiting for the cache to expire. This is the one place the
 * watch page, the native API and the Invidious API all read the list from.
 */
export async function getVideoDocument(
	videoId: string,
	db: Db = defaultDb,
	{ hideAiChannels = true }: AislistOptions = {},
): Promise<VideoDocument> {
	if (!isVideoId(videoId)) {
		throw new HttpError(400, 'BAD_REQUEST', 'Invalid video id')
	}

	await beginPlayback()

	const document = await cached(`video:document:${videoId}`, 10 * 60_000, async () =>
		loadVideoDocument(videoId),
	)

	const recommended = hideAiChannels
		? withoutAislistChannels(document.recommended, (video) => video.authorId, db)
		: document.recommended

	return recommended === document.recommended ? document : { ...document, recommended }
}
