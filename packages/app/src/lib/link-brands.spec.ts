import { describe, expect, it } from 'bun:test'

import { linkAccount, linkBrand, linkHost } from './link-brands'

function account(url: string): string | null {
	const brand = linkBrand(url)

	return brand === null ? null : linkAccount(url, brand)
}

describe('link brands', () => {
	it('matches a service by its host or a subdomain of it', () => {
		expect(linkBrand('https://www.facebook.com/altJ')?.name).toBe('Facebook')
		expect(linkBrand('https://play.spotify.com/artist/1')?.name).toBe('Spotify')
		expect(linkBrand('https://music.apple.com/gb/artist/alt-j/1')?.name).toBe('Apple Music')
		expect(linkBrand('https://twitter.com/alt_J')?.name).toBe('X')
	})

	it('matches no service for other sites, look-alike hosts or unparsable links', () => {
		expect(linkBrand('https://altjband.com')).toBeNull()
		expect(linkBrand('https://notfacebook.com')).toBeNull()
		expect(linkBrand('https://apple.com')).toBeNull()
		expect(linkBrand('not a url')).toBeNull()
	})

	it('names the host without www', () => {
		expect(linkHost('https://www.instagram.com/unknownmortalorchestra')).toBe('instagram.com')
		expect(linkHost('not a url')).toBe('not a url')
	})

	it('reads the account from a profile path only', () => {
		expect(account('https://www.instagram.com/foo.bar_/')).toBe('foo.bar_')
		expect(account('https://www.tiktok.com/@foo')).toBe('foo')
		expect(account('https://bsky.app/profile/foo.bsky.social')).toBe('foo.bsky.social')
		expect(account('https://www.reddit.com/r/foo/')).toBe('r/foo')
		expect(account('https://www.instagram.com/p/abc123')).toBeNull()
		expect(account('https://vm.tiktok.com/abc123')).toBeNull()
		expect(account('https://www.facebook.com/profile.php?id=1')).toBeNull()
		expect(account('https://discord.gg/abc123')).toBeNull()
	})
})
