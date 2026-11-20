import { userPictureUrl } from '#/server/proxy-url'

export interface SearchChannelResult {
	id: string
	/** Handle without "@"; empty string when the channel has none. */
	handle: string
	displayName: string
	/** Proxied avatar URL; null when unavailable. */
	avatarUrl: string | null
	/** Subscriber count text as YouTube returns it, e.g. "16.9M subscribers". */
	subscriberCountText: string
	/** Video count text; currently empty — YouTube no longer returns a count here. */
	videoCountText: string
	descriptionSnippet: string
}

/**
 * Maps a search `Channel` node to SearchChannelResult. Returns null for unrecognised nodes.
 */
// oxlint-disable-next-line typescript/no-explicit-any, eslint/complexity, typescript/explicit-module-boundary-types
export function parseSearchChannel(node: any): SearchChannelResult | null {
	// oxlint-disable-next-line typescript/no-unsafe-member-access
	if (node?.type !== 'Channel') {
		return null
	}

	// oxlint-disable-next-line typescript/no-unsafe-assignment, typescript/no-unsafe-member-access
	const id: string = node.id ?? ''

	if (!id) {
		return null
	}

	// Note: in the YouTube API, subscriberCountText holds the handle and videoCountText holds the
	// subscriber count. The field names are misleading; see Channel.js in youtubei.js.
	// oxlint-disable-next-line typescript/no-unsafe-assignment
	const handleWithAt: string =
		// oxlint-disable-next-line typescript/no-unsafe-call, typescript/no-unsafe-member-access
		node.subscriber_count?.text ?? node.subscriber_count?.toString?.() ?? ''

	// oxlint-disable-next-line eslint/require-unicode-regexp
	const handle = handleWithAt.replace(/^@/, '')

	// oxlint-disable-next-line typescript/no-unsafe-assignment, typescript/no-unsafe-member-access
	const rawAvatarUrl: string | null = node.author?.thumbnails?.[0]?.url ?? null
	// `yt3.ggpht.com` URLs may be protocol-relative ("//yt3.ggpht.com/…")
	// oxlint-disable-next-line typescript/strict-boolean-expressions
	const normalizedUrl = rawAvatarUrl?.startsWith('//') ? `https:${rawAvatarUrl}` : rawAvatarUrl

	return {
		id,
		handle,
		// oxlint-disable-next-line typescript/no-unsafe-assignment, typescript/no-unsafe-member-access
		displayName: node.author?.name ?? '',
		avatarUrl: userPictureUrl(normalizedUrl, 88),
		// oxlint-disable-next-line typescript/no-unsafe-assignment, typescript/no-unsafe-call, typescript/no-unsafe-member-access
		subscriberCountText: node.video_count?.text ?? node.video_count?.toString?.() ?? '',
		videoCountText: '',
		// oxlint-disable-next-line typescript/no-unsafe-assignment
		descriptionSnippet:
			// oxlint-disable-next-line typescript/no-unsafe-call, typescript/no-unsafe-member-access
			node.description_snippet?.text ?? node.description_snippet?.toString?.() ?? '',
	}
}
