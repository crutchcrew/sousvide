import { config } from '../config'
import { HttpError } from '../http'
import { getThumbnailUrl, proxyImage } from '../image'
import { isThumbnailFile, isVideoId } from '../youtube'
import { mediaRoute, type MediaContext } from './media-http'
import { verifyAuxUrl } from './media-urls'

function authorize(ctx: MediaContext): void {
	const signed = ctx.url.searchParams.has('sigh') || ctx.url.searchParams.has('sve')

	if (signed ? !verifyAuxUrl(ctx.url) : !config.public && !ctx.locals.user) {
		throw new HttpError(401, 'UNAUTHENTICATED', 'Invalid media signature')
	}
}

export const thumbnail = mediaRoute('open', async (ctx) => {
	authorize(ctx)
	const { id } = ctx.params
	let file = ctx.params.file ?? ''

	const aliases = {
		'maxres.jpg': 'maxresdefault.jpg',
		'start.jpg': '1.jpg',
		'middle.jpg': '2.jpg',
		'end.jpg': '3.jpg',
	}

	file = Object.entries(aliases).find(([name]) => name === file)?.[1] ?? file

	if (
		!isVideoId(id) ||
		!(isThumbnailFile(file) || /^(?:[123]|mq[123]|maxres[123])\.jpg$/u.test(file))
	) {
		throw new HttpError(404, 'NOT_FOUND', 'Invalid image')
	}

	const response = await proxyImage(getThumbnailUrl({ id, filename: file }))

	return response
})

export const avatar = mediaRoute('open', async (ctx) => {
	authorize(ctx)
	const path = ctx.params.path ?? ''

	if (!/^[\w/=,-]+$/u.test(path) || path.includes('..')) {
		throw new HttpError(404, 'NOT_FOUND', 'Invalid image')
	}

	const response = await proxyImage(new URL(`https://yt3.ggpht.com/${path}`))

	return response
})

export const storyboardImage = mediaRoute('open', async (ctx) => {
	authorize(ctx)
	const path = ctx.params.path ?? ''
	const [host, ...rest] = path.split('/')

	if (!/^i\d?$/u.test(host) || !rest.every((part) => /^[\w$.-]+$/u.test(part) && part !== '..')) {
		throw new HttpError(404, 'NOT_FOUND', 'Invalid image')
	}

	const target = new URL(`https://${host}.ytimg.com/sb/${rest.join('/')}`)
	target.search = ctx.url.search

	for (const key of ['sigh', 'sve', 'sbsigh']) {
		target.searchParams.delete(key)
	}

	const sigh = ctx.url.searchParams.get('sbsigh')

	if (sigh !== null) {
		target.searchParams.set('sigh', sigh)
	}

	const response = await proxyImage(target)

	return response
})
