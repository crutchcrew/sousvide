import { getImage } from 'astro:assets'

import { getThumbnailUrl } from './image'

interface ThumbnailSize {
	/** File name on YouTube's image host, such as `hq720.jpg`. */
	filename: string
	width: number
	height: number
	/** Widths of the `srcset`. */
	widths: readonly number[]
}

export interface ThumbnailImage {
	src: string
	/** Omitted when there is one size only. */
	srcset?: string
}

/* Eleven characters like every id, and none that a URL would escape. */
const PLACEHOLDER_ID = '___________'

const templates = new Map<string, Promise<Required<ThumbnailImage>>>()

async function resolveImage(
	id: string,
	{ filename, width, height, widths }: ThumbnailSize,
): Promise<Required<ThumbnailImage>> {
	const { src, srcSet } = await getImage({
		src: getThumbnailUrl({ id, filename }).href,
		width,
		height,
		widths: [...widths],
	})

	return { src, srcset: srcSet.attribute }
}

/**
 * The optimized image URLs of a video's thumbnail. They differ between videos only by the id, so
 * Astro resolves each size once and every card fills its own id in: a grid needs hundreds of them.
 */
export async function thumbnailImage(id: string, size: ThumbnailSize): Promise<ThumbnailImage> {
	/* An id with a character that a URL escapes can't be filled in as is. */
	if (!/^[\w-]+$/u.test(id)) {
		return resolveImage(id, size)
	}

	const key = `${size.filename} ${size.width}x${size.height} ${size.widths.join(',')}`
	let template = templates.get(key)

	if (template === undefined) {
		template = resolveImage(PLACEHOLDER_ID, size)
		templates.set(key, template)
	}

	const { src, srcset } = await template

	return {
		src: src.replaceAll(PLACEHOLDER_ID, id),
		srcset: srcset.replaceAll(PLACEHOLDER_ID, id),
	}
}
