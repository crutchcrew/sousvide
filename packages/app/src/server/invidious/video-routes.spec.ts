import { afterAll, afterEach, describe, expect, it, spyOn } from 'bun:test'

import { documentPlayerFactory } from '#tests/factories/video-document'

import * as upstream from '../upstream-fetch'
import * as documents from '../video-document'
import { parseVideoDocument } from '../video-document'
import { storyboardUrl, verifyAuxUrl } from './media-urls'
import { parseStoryboards, storyboardVtt } from './storyboards'
import { captions, storyboards, video } from './video-routes'

const doc = parseVideoDocument(documentPlayerFactory.build(), {}, null)

function ctx(query = '') {
	return {
		request: new Request(`https://video.example/api/v1/videos/wjZofJX0v4M${query}`),
		url: new URL(`https://video.example/api/v1/videos/wjZofJX0v4M${query}`),
		params: { id: 'wjZofJX0v4M' },
		locals: { user: null },
		clientAddress: '127.0.0.1',
	}
}

describe('video-routes', () => {
	const get = spyOn(documents, 'getVideoDocument').mockResolvedValue(doc)

	const fetch = spyOn(upstream, 'upstreamFetch')

	afterAll(() => {
		get.mockRestore()
		fetch.mockRestore()
	})

	afterEach(() => {
		get.mockResolvedValue(doc)
		fetch.mockReset()
	})

	it('serves video JSON, HEAD and CORS/preflight-compatible exposed headers', async () => {
		const response = await video(ctx(), true, true)
		expect({
			status: response.status,
			cors: response.headers.get('access-control-allow-origin'),
			exposed: response.headers.get('access-control-expose-headers'),
			body: await response.json(),
		}).toEqual({
			status: 200,
			cors: '*',
			exposed: 'Content-Length, Content-Range, Accept-Ranges',
			body: expect.objectContaining({ videoId: doc.videoId }),
		})
		const context = ctx()
		context.request = new Request(context.request, { method: 'HEAD' })
		const head = await video(context, true, true)
		expect(await head.text()).toBe('')
	})

	it('lists captions and serves VTT through upstreamFetch with translation', async () => {
		const listing = await captions(ctx(), true, true)
		expect(await listing.json()).toEqual({
			captions: [
				{ label: 'English', languageCode: 'en', url: '/api/v1/captions/wjZofJX0v4M?label=English' },
			],
		})
		fetch.mockResolvedValue(new Response('WEBVTT\n\n00:00:00.000 --> 00:00:01.000\nHello\n'))
		const response = await captions(ctx('?lang=en&tlang=fr'), true, true)
		expect({
			type: response.headers.get('content-type'),
			text: await response.text(),
			target: fetch.mock.calls[0]?.[0].searchParams.get('tlang'),
		}).toEqual({
			type: 'text/vtt; charset=utf-8',
			text: 'WEBVTT\n\n00:00:00.000 --> 00:00:01.000\nHello\n',
			target: 'fr',
		})
	})

	it('ports storyboard levels, contiguous VTT cues and sprite selection', async () => {
		const withBoards = {
			...doc,
			storyboardSpec:
				'https://i.ytimg.com/sb/wjZofJX0v4M/storyboard3_L$L/$N.jpg?sqp=abc|160#90#4#2#2#10000#M$M#upstream-sig',
		}

		get.mockResolvedValue(withBoards)
		const [sb] = parseStoryboards(withBoards)
		expect(sb).toMatchObject({ width: 160, height: 90, count: 4, interval: 10_000, imagesCount: 1 })
		const template = storyboardUrl('https://video.example', sb.url)
		const image = new URL(template.replace('$M', '0'))
		expect(verifyAuxUrl(image)).toBe(true)
		const vtt = storyboardVtt(sb, 'https://video.example')
		expect(vtt).toContain('00:00:00.000 --> 00:00:10.000')
		expect(vtt).toContain('#xywh=160,90,158,90')
		const sprite = await storyboards(ctx('?height=90&storyboard=0'), true, true)
		expect(sprite.status).toBe(302)
	})
})
