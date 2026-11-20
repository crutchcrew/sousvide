import { Helpers } from 'youtubei.js'

import type { SearchItem } from '#/server/invidious/search-types'

import { parseOrderedItem } from './ordered'

/**
 * Collects feed items in page order from a browse response. Pages wrap them in sections, grids and
 * rich items whose layout changes often, so any node `parseOrderedItem` doesn't understand is
 * searched through its children instead of being matched by container type.
 */
export function collectFeedItems(roots: readonly (Helpers.YTNode | undefined)[]): SearchItem[] {
	const seen = new Set<Helpers.YTNode>()
	const items: SearchItem[] = []

	function visit(node: Helpers.YTNode): void {
		if (seen.has(node)) {
			return
		}

		seen.add(node)

		const parsed = parseOrderedItem(node)

		if (parsed.length > 0) {
			items.push(...parsed)

			return
		}

		for (const value of Object.values(node)) {
			for (const child of Array.isArray(value) ? value : [value]) {
				if (child instanceof Helpers.YTNode) {
					visit(child)
				}
			}
		}
	}

	for (const root of roots) {
		if (root !== undefined) {
			visit(root)
		}
	}

	return items
}

/** A parsed response field is either one node or a list of them. */
export function responseNodes(result: Helpers.SuperParsedResult | undefined): Helpers.YTNode[] {
	if (result === undefined || result.is_null) {
		return []
	}

	return result.is_array ? result.array() : [result.item()]
}

/** Videos only, first occurrence wins, as upstream's trending and hashtag pages do. */
export function uniqueVideos(items: readonly SearchItem[]): SearchItem[] {
	const ids = new Set<string>()

	return items.filter((entry) => {
		if (entry.kind !== 'video' && entry.kind !== 'shorts') {
			return false
		}

		const fresh = !ids.has(entry.item.id)
		ids.add(entry.item.id)

		return fresh
	})
}
