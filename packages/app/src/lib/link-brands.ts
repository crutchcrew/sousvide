/*
 * The services channels link to most, matched by host. Each has a logo in
 * `features/channel/client/logos/<slug>.svg`, from Simple Icons (CC0).
 */
export interface LinkBrand {
	/** The logo's file name, without `.svg`. */
	slug: string
	name: string
	hosts: string[]
	/** Captures the account name from a profile page's path; without it links show the name only. */
	account?: RegExp
}

/** A profile at the root of the site, such as `instagram.com/<name>` or `tiktok.com/@<name>`. */
const ROOT_PROFILE = /^\/@?(?<account>[\w.-]+)\/?$/u

const BRANDS: LinkBrand[] = [
	{ slug: 'applemusic', name: 'Apple Music', hosts: ['music.apple.com'] },
	{ slug: 'bandcamp', name: 'Bandcamp', hosts: ['bandcamp.com'] },
	{
		slug: 'bluesky',
		name: 'Bluesky',
		hosts: ['bsky.app'],
		account: /^\/profile\/(?<account>[\w.-]+)\/?$/u,
	},
	{
		slug: 'buymeacoffee',
		name: 'Buy Me a Coffee',
		hosts: ['buymeacoffee.com'],
		account: ROOT_PROFILE,
	},
	{ slug: 'deezer', name: 'Deezer', hosts: ['deezer.com', 'deezer.page.link'] },
	{ slug: 'discord', name: 'Discord', hosts: ['discord.com', 'discord.gg'] },
	{
		slug: 'facebook',
		name: 'Facebook',
		hosts: ['facebook.com', 'fb.com', 'fb.me'],
		account: /^\/(?!profile\.php)(?<account>[\w.-]+)\/?$/u,
	},
	{ slug: 'github', name: 'GitHub', hosts: ['github.com'], account: ROOT_PROFILE },
	{
		slug: 'instagram',
		name: 'Instagram',
		hosts: ['instagram.com', 'instagr.am'],
		account: ROOT_PROFILE,
	},
	{ slug: 'kofi', name: 'Ko-fi', hosts: ['ko-fi.com'], account: ROOT_PROFILE },
	{ slug: 'linktree', name: 'Linktree', hosts: ['linktr.ee'], account: ROOT_PROFILE },
	{ slug: 'patreon', name: 'Patreon', hosts: ['patreon.com'], account: ROOT_PROFILE },
	{ slug: 'pinterest', name: 'Pinterest', hosts: ['pinterest.com', 'pin.it'] },
	{
		slug: 'reddit',
		name: 'Reddit',
		hosts: ['reddit.com'],
		account: /^\/(?<account>(?:r|u|user)\/[\w-]+)\/?$/u,
	},
	{
		slug: 'snapchat',
		name: 'Snapchat',
		hosts: ['snapchat.com'],
		account: /^\/(?:add\/|@)(?<account>[\w.-]+)\/?$/u,
	},
	{ slug: 'soundcloud', name: 'SoundCloud', hosts: ['soundcloud.com'], account: ROOT_PROFILE },
	{ slug: 'spotify', name: 'Spotify', hosts: ['spotify.com', 'spotify.link'] },
	{ slug: 'substack', name: 'Substack', hosts: ['substack.com'] },
	{ slug: 'telegram', name: 'Telegram', hosts: ['t.me', 'telegram.me'], account: ROOT_PROFILE },
	{
		slug: 'threads',
		name: 'Threads',
		hosts: ['threads.net', 'threads.com'],
		account: ROOT_PROFILE,
	},
	{ slug: 'tidal', name: 'TIDAL', hosts: ['tidal.com'] },
	{ slug: 'tiktok', name: 'TikTok', hosts: ['tiktok.com'], account: ROOT_PROFILE },
	{ slug: 'tumblr', name: 'Tumblr', hosts: ['tumblr.com'] },
	{ slug: 'twitch', name: 'Twitch', hosts: ['twitch.tv'], account: ROOT_PROFILE },
	{ slug: 'vimeo', name: 'Vimeo', hosts: ['vimeo.com'] },
	{ slug: 'whatsapp', name: 'WhatsApp', hosts: ['whatsapp.com', 'wa.me'] },
	{ slug: 'x', name: 'X', hosts: ['x.com', 'twitter.com'], account: ROOT_PROFILE },
	{ slug: 'youtube', name: 'YouTube', hosts: ['youtube.com', 'youtu.be'] },
]

/** The link's host without `www.`; the URL itself when it doesn't parse. */
export function linkHost(url: string): string {
	try {
		return new URL(url).hostname.replace(/^www\./u, '')
	} catch {
		return url
	}
}

/** The service a link points at, by its host or a subdomain of it; null for any other site. */
export function linkBrand(url: string): LinkBrand | null {
	const host = linkHost(url).toLowerCase()

	return (
		BRANDS.find((brand) =>
			brand.hosts.some((known) => host === known || host.endsWith(`.${known}`)),
		) ?? null
	)
}

/**
 * The account a service link names in its path, null when it names none. Only the service's own hosts
 * count: a subdomain can be a link shortener, whose path is a code (`vm.tiktok.com/<code>`).
 */
export function linkAccount(url: string, brand: LinkBrand): string | null {
	if (brand.account === undefined || !brand.hosts.includes(linkHost(url).toLowerCase())) {
		return null
	}

	return brand.account.exec(new URL(url).pathname)?.groups?.account ?? null
}
