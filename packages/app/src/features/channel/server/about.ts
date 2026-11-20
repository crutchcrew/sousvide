import { YTNodes } from 'youtubei.js'

import type { ChannelAbout, ChannelLink } from './types'

/**
 * `unwrapRedirectUrl` plus a scheme for the bare hosts YouTube shows in the new About view
 * ("twitch.tv/samifying"); null for anything that isn't http(s), such as `javascript:` or `mailto:`.
 */
function httpUrl(raw: string): string | null {
	const url = unwrapRedirectUrl(raw.trim())

	if (url === '') {
		return null
	}

	// oxlint-disable-next-line eslint/require-unicode-regexp
	const withScheme = /^[a-z][a-z\d+.-]*:/i.test(url) ? url : `https://${url}`

	// oxlint-disable-next-line eslint/require-unicode-regexp
	return /^https?:\/\//i.test(withScheme) ? withScheme : null
}

/**
 * Unwraps a YouTube redirect URL (`youtube.com/redirect?q=<url>`) to its real target.
 * Returns the original string unchanged when it's not a redirect or the `q` value isn't http(s).
 */
function unwrapRedirectUrl(raw: string): string {
	try {
		const parsed = new URL(raw)

		if (
			(parsed.hostname === 'www.youtube.com' || parsed.hostname === 'youtube.com') &&
			parsed.pathname === '/redirect'
		) {
			const q = parsed.searchParams.get('q')

			// oxlint-disable-next-line typescript/strict-boolean-expressions
			if (q && (q.startsWith('https://') || q.startsWith('http://'))) {
				return q
			}
		}
	} catch {
		// Malformed URL — fall through
	}

	return raw
}

/** Minimal interface needed from youtubei.js YTNode to type-check parseAbout without importing YTNode. */
export interface YTNodeLike {
	is: (...types: { type: string }[]) => boolean
}

/**
 * Parses the result of `Channel#getAbout()` into a `ChannelAbout` value. Pure function — no network
 * I/O — exported for unit testing. Returns null when the argument is null/undefined.
 *
 * Handles both `AboutChannel` (modern, wraps an `AboutChannelView`) and the legacy
 * `ChannelAboutFullMetadata` that older channels still return.
 */
// oxlint-disable-next-line eslint/complexity
export function parseAbout(raw: YTNodeLike | null | undefined): ChannelAbout | null {
	if (raw === null || raw === undefined) {
		return null
	}

	if (raw.is(YTNodes.AboutChannel)) {
		// Modern AboutChannel wraps an AboutChannelView.
		// oxlint-disable-next-line typescript/no-unsafe-type-assertion, anti-slop/no-chained-type-assertions, anti-slop/require-safety-comment-for-type-assertion
		const node = raw as unknown as InstanceType<typeof YTNodes.AboutChannel>
		const view = node.metadata

		if (!view) {
			return null
		}

		// oxlint-disable-next-line typescript/no-unnecessary-condition
		const links: ChannelLink[] = (view.links ?? []).flatMap(
			(link: { title?: { toString: () => string }; link?: { toString: () => string } }) => {
				const title = link.title?.toString() ?? ''
				const rawUrl = link.link?.toString() ?? ''
				const url = httpUrl(rawUrl)

				if (url === null) {
					return []
				}

				return [{ title, url }]
			},
		)

		return {
			description: view.description ?? '',
			links,
			canonicalUrl: httpUrl(view.canonical_channel_url ?? ''),
			country: view.country ?? null,
			joined: view.joined_date?.toString() ?? null,
			views: view.view_count ?? null,
		}
	}

	// Legacy ChannelAboutFullMetadata.
	if (raw.is(YTNodes.ChannelAboutFullMetadata)) {
		// oxlint-disable-next-line typescript/no-unsafe-type-assertion, anti-slop/no-chained-type-assertions, anti-slop/require-safety-comment-for-type-assertion
		const full = raw as unknown as InstanceType<typeof YTNodes.ChannelAboutFullMetadata>

		// oxlint-disable-next-line typescript/no-unnecessary-condition
		const links: ChannelLink[] = (full.primary_links ?? []).flatMap(
			(link: {
				title?: { toString: () => string }
				endpoint?: { metadata?: { url?: string } }
			}) => {
				const title = link.title?.toString() ?? ''
				const rawUrl = link.endpoint?.metadata?.url ?? ''
				const url = httpUrl(rawUrl)

				if (url === null) {
					return []
				}

				return [{ title, url }]
			},
		)

		return {
			// oxlint-disable-next-line typescript/no-unnecessary-condition
			description: full.description?.toString() ?? '',
			links,
			// oxlint-disable-next-line typescript/no-unnecessary-condition
			canonicalUrl: httpUrl(full.canonical_channel_url ?? ''),
			// oxlint-disable-next-line typescript/no-unnecessary-condition
			country: full.country?.toString() ?? null,
			// oxlint-disable-next-line typescript/no-unnecessary-condition
			joined: full.joined_date?.toString() ?? null,
			// oxlint-disable-next-line typescript/no-unnecessary-condition
			views: full.view_count?.toString() ?? null,
		}
	}

	return null
}
