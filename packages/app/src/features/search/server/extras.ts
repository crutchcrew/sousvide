import { YTNodes, type Misc } from 'youtubei.js'

import { escapeHtml } from '#/lib/linkify'
import type { SearchVideoExtras } from '#/server/invidious/search-types'
import { isDuration } from '#/server/youtube'

import { gridVideoAuthor } from './grid-video'
import { lockupLength, lockupVerified } from './lockup-metadata'

function badges(text: string): SearchVideoExtras {
	return {
		is4k: /\b4K\b/iu.test(text),
		is8k: /\b8K\b/iu.test(text),
		isNew: /\bNew\b/iu.test(text),
		isVr180: /\bVR180\b/iu.test(text),
		isVr360: /\b360(?:°|\b)/iu.test(text),
		is3d: /\b3D\b/iu.test(text),
		hasCaptions: /\b(?:CC|Subtitles)\b/iu.test(text),
		premium: /\b(?:Premium|Members only)\b/iu.test(text),
	}
}

export function searchVideoExtras(
	node: YTNodes.Video | YTNodes.GridVideo | YTNodes.LockupView | YTNodes.ShortsLockupView,
): SearchVideoExtras {
	if (node instanceof YTNodes.Video) {
		return videoRendererExtras(node)
	}

	if (node instanceof YTNodes.GridVideo) {
		return gridVideoExtras(node)
	}

	if (node instanceof YTNodes.ShortsLockupView) {
		return { viewCountText: node.overlay_metadata.secondary_text?.text ?? '' }
	}

	const rows = node.metadata?.metadata?.metadata_rows ?? []
	const parts = rows.flatMap((row) => row.metadata_parts ?? []).map((part) => part.text?.text ?? '')

	const badgeText = rows
		.flatMap((row) => row.badges)
		.map((badge) => badge.text)
		.join(' ')

	return {
		...badges(badgeText),
		lengthText: lockupLength(node),
		verified: lockupVerified(node),
		viewCountText: parts.find((text) => /views?/iu.test(text)) ?? '',
		publishedText: parts.find((text) => text.endsWith('ago')) ?? '',
	}
}

function videoRendererExtras(node: YTNodes.Video): SearchVideoExtras {
	return {
		...badges(node.badges.map((badge) => badge.label ?? '').join(' ')),
		verified: node.author.is_verified === true || node.author.is_verified_artist === true,
		viewCountText: node.view_count?.text ?? node.short_view_count?.text ?? '',
		publishedText: node.published?.text ?? '',
		descriptionSnippet:
			node.description_snippet?.text ??
			node.snippets?.map((snippet) => snippet.text.text).join(' ') ??
			'',
		descriptionHtml:
			(node.description_snippet ? descriptionHtml(node.description_snippet) : undefined) ??
			node.snippets?.map((snippet) => descriptionHtml(snippet.text)).join(' ') ??
			'',
		lengthText: node.length_text?.text ?? '',
	}
}

/* A grid item has no description, and its time overlay reads `LIVE` rather than a length during a stream. */
function gridVideoExtras(node: YTNodes.GridVideo): SearchVideoExtras {
	const author = gridVideoAuthor(node)
	const length = node.duration?.text

	return {
		verified: author?.is_verified === true || author?.is_verified_artist === true,
		viewCountText: node.views.text ?? '',
		publishedText: node.published.text ?? '',
		lengthText: length !== undefined && isDuration(length) ? length : '',
	}
}

function descriptionHtml(text: Misc.Text): string {
	return text.runs ? (text.toHTML() ?? '') : escapeHtml(text.text ?? '')
}
