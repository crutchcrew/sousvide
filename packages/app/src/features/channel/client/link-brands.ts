/*
 * The services channels link to most, matched by host. Each has a logo in `logos/<slug>.svg`, from
 * Simple Icons (CC0).
 */
export interface LinkBrand {
	/** The logo's file name in `logos/`, without `.svg`. */
	slug: string
	name: string
	hosts: string[]
}

const BRANDS: LinkBrand[] = [
	{ slug: 'applemusic', name: 'Apple Music', hosts: ['music.apple.com'] },
	{ slug: 'bandcamp', name: 'Bandcamp', hosts: ['bandcamp.com'] },
	{ slug: 'bluesky', name: 'Bluesky', hosts: ['bsky.app'] },
	{ slug: 'buymeacoffee', name: 'Buy Me a Coffee', hosts: ['buymeacoffee.com'] },
	{ slug: 'deezer', name: 'Deezer', hosts: ['deezer.com', 'deezer.page.link'] },
	{ slug: 'discord', name: 'Discord', hosts: ['discord.com', 'discord.gg'] },
	{ slug: 'facebook', name: 'Facebook', hosts: ['facebook.com', 'fb.com', 'fb.me'] },
	{ slug: 'github', name: 'GitHub', hosts: ['github.com'] },
	{ slug: 'instagram', name: 'Instagram', hosts: ['instagram.com', 'instagr.am'] },
	{ slug: 'kofi', name: 'Ko-fi', hosts: ['ko-fi.com'] },
	{ slug: 'linktree', name: 'Linktree', hosts: ['linktr.ee'] },
	{ slug: 'patreon', name: 'Patreon', hosts: ['patreon.com'] },
	{ slug: 'pinterest', name: 'Pinterest', hosts: ['pinterest.com', 'pin.it'] },
	{ slug: 'reddit', name: 'Reddit', hosts: ['reddit.com'] },
	{ slug: 'snapchat', name: 'Snapchat', hosts: ['snapchat.com'] },
	{ slug: 'soundcloud', name: 'SoundCloud', hosts: ['soundcloud.com'] },
	{ slug: 'spotify', name: 'Spotify', hosts: ['spotify.com', 'spotify.link'] },
	{ slug: 'substack', name: 'Substack', hosts: ['substack.com'] },
	{ slug: 'telegram', name: 'Telegram', hosts: ['t.me', 'telegram.me'] },
	{ slug: 'threads', name: 'Threads', hosts: ['threads.net', 'threads.com'] },
	{ slug: 'tidal', name: 'TIDAL', hosts: ['tidal.com'] },
	{ slug: 'tiktok', name: 'TikTok', hosts: ['tiktok.com'] },
	{ slug: 'tumblr', name: 'Tumblr', hosts: ['tumblr.com'] },
	{ slug: 'twitch', name: 'Twitch', hosts: ['twitch.tv'] },
	{ slug: 'vimeo', name: 'Vimeo', hosts: ['vimeo.com'] },
	{ slug: 'whatsapp', name: 'WhatsApp', hosts: ['whatsapp.com', 'wa.me'] },
	{ slug: 'x', name: 'X', hosts: ['x.com', 'twitter.com'] },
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
