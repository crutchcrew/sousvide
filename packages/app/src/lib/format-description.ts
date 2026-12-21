import { linkAccount, linkBrand, linkHost, type LinkBrand } from './link-brands'
import { escapeHtml, rewriteYoutubeUrl, unwrapYoutubeRedirect, URL_RE } from './linkify'
import { handleFromUrl } from './youtube-handle'

/** Where a link in a channel's text leads and what to call it. */
export interface DescribedLink {
	href: string
	/** Whether `href` is a page of this instance. */
	internal: boolean
	host: string
	brand: LinkBrand | null
	label: string
	/** Whether the label names a page or an account, rather than spelling out the address. */
	badge: boolean
}

/** Longest address shown for a link to a site without a badge. */
const MAX_ADDRESS = 40

/** A profile page as Mastodon and other fediverse servers write it, on any host. */
const FEDIVERSE_PROFILE = /^\/(?<profile>@[\w.-]+)\/?$/u

/** Names the instance page a YouTube link was rewritten to. */
function internalLabel(route: string): string {
	if (route.startsWith('/watch?')) {
		return 'Video'
	}

	if (route.startsWith('/playlist?')) {
		return 'Playlist'
	}

	const handle = handleFromUrl(route)

	return handle === null ? 'Channel' : `@${handle}`
}

/** The host and as much of the path as fits, with an ellipsis for whatever is left out. */
function shortAddress(url: URL, host: string): string {
	const address = `${host}${url.pathname.replace(/\/$/u, '')}`
	const cut = address.length > MAX_ADDRESS || url.search !== '' || url.hash !== ''

	return cut ? `${address.slice(0, MAX_ADDRESS)}…` : address
}

/** Resolves an http(s) link: YouTube pages to this instance, known services to their name. */
export function describeLink(rawUrl: string): DescribedLink {
	const href = unwrapYoutubeRedirect(rawUrl)
	const host = linkHost(href)
	const brand = linkBrand(href)
	const route = rewriteYoutubeUrl(href)

	if (route !== null) {
		return { href: route, internal: true, host, brand, label: internalLabel(route), badge: true }
	}

	const external = { href, internal: false, host, brand }

	if (brand !== null) {
		const account = linkAccount(href, brand)
		const label = account === null ? brand.name : `${brand.name} · ${account}`

		return { ...external, label, badge: true }
	}

	const url = URL.parse(href)

	if (url === null) {
		return { ...external, label: href, badge: false }
	}

	const profile = FEDIVERSE_PROFILE.exec(url.pathname)?.groups?.profile

	return profile === undefined
		? { ...external, label: shortAddress(url, host), badge: false }
		: { ...external, label: `${host} · ${profile}`, badge: true }
}

const PLAY_GLYPH =
	'<svg aria-hidden="true" viewBox="0 0 24 24" fill="currentColor"><path d="M6 3v18l15-9z"/></svg>'

const GLOBE_GLYPH =
	'<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c5 5 5 13 0 18M12 3c-5 5-5 13 0 18"/></svg>'

/* `badge` is made for labels on media, which can't be clicked or selected; a link can. */
const BADGE_CLASS =
	'badge badge-pill badge-muted pointer-events-auto max-w-full cursor-pointer align-middle select-text hover:bg-hover'

/** Resolves a service to the URL of its logo; the caller's bundler knows where the files are. */
export type LogoUrl = (brand: LinkBrand) => string | undefined

function badgeIcon(link: DescribedLink, logoUrl: LogoUrl): string {
	if (link.internal) {
		return /^\/(?:watch|playlist)\?/u.test(link.href) ? PLAY_GLYPH : ''
	}

	const logo = link.brand === null ? undefined : logoUrl(link.brand)

	/* A mask, as in link-logo.svelte, so the logo takes the text color in either theme. */
	return logo === undefined
		? GLOBE_GLYPH
		: `<span aria-hidden="true" class="size-3 shrink-0 bg-current mask-(--logo) mask-contain mask-center mask-no-repeat" style="${escapeHtml(`--logo:url("${logo}")`)}"></span>`
}

function linkHtml(url: string, logoUrl: LogoUrl): string {
	/* `https://` followed by something that is no address stays text. */
	if (!URL.canParse(url)) {
		return escapeHtml(url)
	}

	const link = describeLink(url)
	const leaving = link.internal ? '' : ' rel="noreferrer noopener nofollow" target="_blank"'
	const label = escapeHtml(link.label)

	const [className, content] = link.badge
		? [BADGE_CLASS, `${badgeIcon(link, logoUrl)}<span class="truncate">${label}</span>`]
		: ['underline underline-offset-2 hover:text-muted-foreground', label]

	return `<a href="${escapeHtml(link.href)}" title="${escapeHtml(unwrapYoutubeRedirect(url))}"${leaving} class="${className}">${content}</a>`
}

/** Inline code, or a URL. Backticks inside a word are apostrophes, not code. */
const CODE_OR_URL = new RegExp(
	`(?<![\\p{L}\\p{N}\`])\`(?<code>[^\`\\s](?:[^\`]*[^\`\\s])?)\`(?![\\p{L}\\p{N}\`])|${URL_RE.source}`,
	'gu',
)

/** Markers a URL ran into (`**https://example.com**`), with any punctuation before them. */
const TRAILING_MARKERS = /[.,;:!?)]*[*~]+$/u

/** A `_` or `__` that starts a phrase and is still open where the text ends. */
const OPEN_UNDERSCORE = /(?<![\p{L}\p{N}_])(?<marker>__?)(?![\s_])[^_]*$/u

/**
 * `*`, `_`, `**`, `__` or `~~` hugging a phrase. A marker inside a word, next to a space or beside
 * another of its kind is a stray character: `snake_case`, `5 * 3`, `*****`, `¯\_(ツ)_/¯`.
 */
const EMPHASIS =
	/(?<![\p{L}\p{N}*_~\\/)\]^])(?<marker>(?<char>[*_~])\k<char>?)(?!\s|\k<char>).*?(?!\k<char>)\S\k<marker>(?![\p{L}\p{N}*_~/^])/gu

const EMPHASIS_TAGS = new Map([
	['*', 'em'],
	['_', 'em'],
	['**', 'strong'],
	['__', 'strong'],
	['~~', 's'],
])

function emphasize(html: string): string {
	return html.replaceAll(EMPHASIS, (match, marker: string) => {
		const tag = EMPHASIS_TAGS.get(marker)
		const content = match.slice(marker.length, -marker.length)

		/* Nothing to stress in `(*.*)`; entities are escaped punctuation, not letters. */
		return tag !== undefined && /[\p{L}\p{N}]/u.test(content.replaceAll(/&#?\w+;/gu, ''))
			? `<${tag}>${emphasize(content)}</${tag}>`
			: `${marker}${emphasize(content)}${marker}`
	})
}

/** A Unicode noncharacter, which no text can mean: it holds the place of finished HTML. */
const HOLD = String.fromCodePoint(0xff_ff)

const HELD = new RegExp(`${HOLD}(?<index>\\d+)${HOLD}`, 'gu')

function formatInline(text: string, logoUrl: LogoUrl): string {
	const held: string[] = []

	/* Code and links are set aside first, so the `_` and `*` in them are never read as emphasis. */
	const rest = text.replaceAll(CODE_OR_URL, (match, code: string | undefined, start: number) => {
		if (code !== undefined) {
			held.push(`<code class="rounded-sm bg-muted px-1 font-mono">${escapeHtml(code)}</code>`)

			return `${HOLD}${held.length - 1}${HOLD}`
		}

		/* YouTube cuts a channel's short description at any character; half an address leads elsewhere. */
		if (text.slice(start + match.length) === '...') {
			return match
		}

		/* A handle can end in `_`, so that one is only a marker when it closes one opened before the URL. */
		const opened = OPEN_UNDERSCORE.exec(text.slice(0, start))?.groups?.marker
		let url = match.replace(TRAILING_MARKERS, '')

		if (opened !== undefined && url.endsWith(opened)) {
			url = url.slice(0, -opened.length).replace(/[.,;:!?)]+$/u, '')
		}

		held.push(linkHtml(url, logoUrl))

		return `${HOLD}${held.length - 1}${HOLD}${match.slice(url.length)}`
	})

	return emphasize(escapeHtml(rest)).replaceAll(HELD, (_, index: string) => held[Number(index)])
}

const HEADING = /^#{1,6} +(?<text>\S.*)$/u

const BULLET = /^[-*+] +(?<text>\S.*)$/u

const NUMBERED = /^(?<number>[1-9]\d{0,2})\. +(?<text>\S.*)$/u

/**
 * Converts a channel's plain-text description to safe HTML: links, and the small part of Markdown
 * channels write. All of the text is escaped before any markup is added, so nothing in it can become
 * HTML. Meant for a `whitespace-pre-wrap` element: line breaks and spaces are kept as they are, and
 * text that isn't Markdown reads as it was written, a single `- line` included: it takes two in a row
 * to make a list.
 */
export function formatDescription(text: string, logoUrl: LogoUrl): string {
	const lines = text.replaceAll(HOLD, '').split(/\r?\n/u)
	let html = ''
	let index = 0

	while (index < lines.length) {
		const list = readList(lines, index, logoUrl)

		if (list !== null) {
			html += list.html
			index = list.end
			continue
		}

		const heading = HEADING.exec(lines[index])?.groups?.text

		html +=
			heading === undefined
				? formatInline(lines[index], logoUrl)
				: `<strong>${formatInline(heading, logoUrl)}</strong>`
		index += 1

		if (index < lines.length) {
			html += '\n'
		}
	}

	return html
}

/** The list starting at a line and the line after it; null when fewer than two items follow each other. */
function readList(
	lines: string[],
	start: number,
	logoUrl: LogoUrl,
): { html: string; end: number } | null {
	const ordered = NUMBERED.test(lines[start])
	const pattern = ordered ? NUMBERED : BULLET
	const items: string[] = []

	for (let index = start; index < lines.length; index += 1) {
		const item = pattern.exec(lines[index])?.groups

		if (item === undefined) {
			break
		}

		/* `value` keeps the numbers the channel wrote, in whatever order. */
		items.push(
			ordered
				? `<li value="${item.number}">${formatInline(item.text, logoUrl)}</li>`
				: `<li>${formatInline(item.text, logoUrl)}</li>`,
		)
	}

	if (items.length < 2) {
		return null
	}

	const [tag, className] = ordered ? ['ol', 'list-decimal pl-8'] : ['ul', 'list-disc pl-5']

	return {
		html: `<${tag} class="${className}">${items.join('')}</${tag}>`,
		end: start + items.length,
	}
}
