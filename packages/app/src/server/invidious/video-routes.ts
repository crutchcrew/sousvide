import { hidesAiChannels } from '../aislist'
import { siteOrigin } from '../csrf'
import { HttpError, queryInt } from '../http'
import { upstreamFetch } from '../upstream-fetch'
import { getVideoDocument } from '../video-document'
import { invidiousVideo } from '../video.invidious'
import { isVideoId } from '../youtube'
import { INVIDIOUS_JSON } from './http'
import { mediaRoute, type MediaContext } from './media-http'
import { storyboardUrl } from './media-urls'
import { parseStoryboards, storyboardItems, storyboardVtt } from './storyboards'

function videoId(ctx: MediaContext): string {
	if (!isVideoId(ctx.params.id)) {
		throw new HttpError(400, 'BAD_REQUEST', 'Invalid video id')
	}

	return ctx.params.id
}

export const video = mediaRoute('instance', async (ctx) => {
	const doc = await getVideoDocument(videoId(ctx), undefined, {
		hideAiChannels: hidesAiChannels(ctx.locals.user),
	})

	const now = Math.floor(Date.now() / 1000)

	const value = invidiousVideo(doc, {
		origin: siteOrigin(ctx.request),
		now,
		userId: ctx.locals.user?.id,
	})

	return Response.json(value, INVIDIOUS_JSON)
})

export const captions = mediaRoute('instance', async (ctx) => {
	const doc = await getVideoDocument(videoId(ctx))
	const label = ctx.url.searchParams.get('label')
	const lang = ctx.url.searchParams.get('lang')

	if (label === null && lang === null) {
		return Response.json(
			{
				captions: doc.captionTracks.map((track) => ({
					label: track.name,
					languageCode: track.languageCode,
					url: `/api/v1/captions/${doc.videoId}?label=${encodeURIComponent(track.name)}`,
				})),
			},
			INVIDIOUS_JSON,
		)
	}

	const track = doc.captionTracks.find((candidate) =>
		label === null ? candidate.languageCode === lang : candidate.name === label,
	)

	if (!track) {
		throw new HttpError(404, 'NOT_FOUND', 'Requested caption does not exist')
	}

	const target = new URL(track.baseUrl)

	if (
		target.protocol !== 'https:' ||
		!['www.youtube.com', 'youtube.com'].includes(target.hostname) ||
		target.pathname !== '/api/timedtext' ||
		target.port ||
		target.username ||
		target.password
	) {
		throw new HttpError(500, 'UPSTREAM', 'Invalid caption URL')
	}

	target.searchParams.set('fmt', 'vtt')
	const tlang = ctx.url.searchParams.get('tlang')

	if (tlang !== null) {
		target.searchParams.set('tlang', tlang)
	}

	const upstream = await upstreamFetch(target, {
		method: ctx.request.method === 'HEAD' ? 'HEAD' : 'GET',
		headers: new Headers(),
		signal: AbortSignal.any([ctx.request.signal, AbortSignal.timeout(10_000)]),
	})

	if (!upstream.ok) {
		await upstream.body?.cancel()
		throw new HttpError(502, 'UPSTREAM', 'Caption request failed')
	}

	return new Response(upstream.body, { headers: { 'Content-Type': 'text/vtt; charset=utf-8' } })
})

export const storyboards = mediaRoute('instance', async (ctx) => {
	const doc = await getVideoDocument(videoId(ctx))
	const origin = siteOrigin(ctx.request)
	const width = queryInt(ctx.url, 'width', { min: 1, max: 10_000, default: 0 })
	const height = queryInt(ctx.url, 'height', { min: 1, max: 10_000, default: 0 })
	const sprite = queryInt(ctx.url, 'storyboard', { min: 0, max: 100_000, default: -1 })

	if (width === 0 && height === 0 && sprite < 0) {
		return Response.json({ storyboards: storyboardItems(doc, origin) }, INVIDIOUS_JSON)
	}

	const levels = parseStoryboards(doc)

	const sb =
		width || height
			? levels.find((level) => level.width === width || level.height === height)
			: levels.at(0)

	if (!sb) {
		throw new HttpError(404, 'NOT_FOUND', 'Storyboard not found')
	}

	if (sprite >= 0) {
		if (sprite >= sb.imagesCount) {
			throw new HttpError(404, 'NOT_FOUND', 'Storyboard not found')
		}

		const location = storyboardUrl(origin, sb.url.replace('$M', `${sprite}`))

		return new Response(null, {
			status: 302,
			headers: { Location: location },
		})
	}

	return new Response(storyboardVtt(sb, origin), {
		headers: { 'Content-Type': 'text/vtt; charset=utf-8' },
	})
})
