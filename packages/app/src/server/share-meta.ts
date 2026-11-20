import type { ShareImage, ShareMeta } from '#/lib/share-meta'
import { publicUrl } from '#/server/public-url'

/** The tags a page renders, with every fallback applied. */
interface ResolvedShareMeta {
	title: string
	description: string
	type: ShareMeta['type']
	url: string | null
	image: ShareImage
	video: NonNullable<ShareMeta['video']> | null
}

const tagline = 'A self-hosted YouTube front-end'

/**
 * Resolves the link preview tags a page renders, filling each one it has no value for. A page
 * without a `share` (or with one that lacks an image) still previews with the site-wide card.
 */
export function shareMeta(
	share: ShareMeta | null,
	{
		title,
		requestUrl,
		publicOrigin,
	}: { title: string; requestUrl: URL; publicOrigin?: string | null },
): ResolvedShareMeta {
	return {
		title: share?.title ?? title,
		description: share?.description ?? tagline,
		type: share?.type ?? 'website',
		url: share?.url ?? null,
		/* A page without its own image (an empty playlist) still previews with the site card. */
		image: share?.image ?? {
			url: publicUrl('/social-preview.png', requestUrl, publicOrigin),
			width: 1280,
			height: 640,
			alt: 'sousvide',
		},
		video: share?.video ?? null,
	}
}
