import { describe, expect, it } from 'bun:test'

import { describeLink, formatDescription } from './format-description'

function format(text: string): string {
	return formatDescription(text, (brand) => `/logos/${brand.slug}.svg`)
}

/** The text a reader sees. */
function visible(html: string): string {
	return html.replaceAll(/<[^>]*>/gu, '')
}

describe('formatDescription', () => {
	it('escapes everything the channel wrote', () => {
		expect(format('<b title="x">Tom & Ann\'s</b>')).toBe(
			'&lt;b title=&quot;x&quot;&gt;Tom &amp; Ann&#39;s&lt;/b&gt;',
		)
		expect(format('**<i>x</i>** and `<i>`')).toBe(
			'<strong>&lt;i&gt;x&lt;/i&gt;</strong> and <code class="rounded-sm bg-muted px-1 font-mono">&lt;i&gt;</code>',
		)
		expect(format('- <i>\n- # <u>')).toContain('<li>&lt;i&gt;</li><li># &lt;u&gt;</li>')
	})

	it('links http and https only', () => {
		for (const text of [
			// oxlint-disable-next-line eslint/no-script-url -- An inert value that must stay text
			'javascript:void(0)',
			'data:text/plain,hello',
			'ftp://example.com/file',
			'//example.com',
			'https://[example',
		]) {
			expect(format(text)).toBe(text)
		}
	})

	it('ends a URL at a quote or an angle bracket, so it stays inside its attribute', () => {
		const html = format('https://example.com/a"title="b and https://example.com/c<i>&d')

		expect(html).toContain('href="https://example.com/a"')
		expect(html).toContain('</a>&quot;title=&quot;b and ')
		expect(html).toContain('href="https://example.com/c"')
		expect(html).toContain('</a>&lt;i&gt;&amp;d')
	})

	it('escapes the target of a YouTube redirect, which can hold quotes', () => {
		const target = encodeURIComponent('https://example.com/?a="b"<c>')
		const html = format(`https://www.youtube.com/redirect?q=${target}`)

		expect(html).toContain('href="https://example.com/?a=&quot;b&quot;&lt;c&gt;"')
		expect(html).not.toContain('"b"')
	})

	it('keeps a redirect to anything but http(s) on YouTube', () => {
		const link = describeLink('https://www.youtube.com/redirect?q=mailto%3Aa%40example.com')

		expect(link.href).toStartWith('https://www.youtube.com/redirect?')
	})

	it('renders emphasis, strong, strikethrough and code', () => {
		expect(format('*a b* _c_ **d** __e__ ~~f~~ **g _h_**')).toBe(
			'<em>a b</em> <em>c</em> <strong>d</strong> <strong>e</strong> <s>f</s> <strong>g <em>h</em></strong>',
		)
		expect(format('run `a *b* https://example.com`')).toEndWith('>a *b* https://example.com</code>')
	})

	it('renders a heading as bold text of the same size', () => {
		expect(format('## About *us*\nHi')).toBe('<strong>About <em>us</em></strong>\nHi')
	})

	it('renders lists of two or more items, keeping their numbers and the text around them', () => {
		expect(format('Uploads:\n- Mon\n- Tue\n\nBye')).toBe(
			'Uploads:\n<ul class="list-disc pl-5"><li>Mon</li><li>Tue</li></ul>\nBye',
		)
		expect(format('3. c\n1. a')).toBe(
			'<ol class="list-decimal pl-8"><li value="3">c</li><li value="1">a</li></ol>',
		)
	})

	it('leaves text that only looks like Markdown as it was written', () => {
		for (const text of [
			'snake_case_name and 5 * 3 * 2',
			'*Terms apply. * not included',
			'***** SALE *****',
			String.raw`¯\_(ツ)_/¯ (*.*) ^_^`,
			'f*ck, sh*t',
			'#1 channel, #music #live',
			'- Yaro',
			'- one\n  - nested\n- two',
			'2010. A year.',
			'don`t, won`t',
			'  two  spaces\n\n\ttab',
		]) {
			expect(visible(format(text)).replaceAll('&#96;', '`')).toBe(text)
			expect(format(text)).not.toContain('<')
		}
	})

	it('shows an unknown link as its host and a short path', () => {
		expect(format('See https://www.example.com/shop/.')).toBe(
			'See <a href="https://www.example.com/shop/" title="https://www.example.com/shop/" rel="noreferrer noopener nofollow" target="_blank" class="underline underline-offset-2 hover:text-muted-foreground">example.com/shop</a>.',
		)
		expect(describeLink('https://example.com/a?utm=1').label).toBe('example.com/a…')
		expect(describeLink(`https://example.com/${'a'.repeat(60)}`).label).toHaveLength(41)
		/* The real host, not the user name in front of it. */
		expect(describeLink('https://youtube.com@example.com/a').label).toBe('example.com/a')
	})

	it('leaves an address YouTube cut short as text', () => {
		expect(format('Follow https://instagram.com/fo...')).toBe('Follow https://instagram.com/fo...')
	})

	it('keeps the markers around a link out of it, and the ones inside', () => {
		expect(format('**Shop: https://example.com/a_b_c.**')).toMatch(
			/^<strong>Shop: <a href="https:\/\/example\.com\/a_b_c" .*<\/a>\.<\/strong>$/u,
		)
		expect(format('_https://example.com/a_')).toMatch(/^<em><a href="https:\/\/example\.com\/a" /u)
		expect(format('__Watch: https://youtu.be/abc.__')).toMatch(
			/^<strong>Watch: <a href="\/watch\?v=abc" .*<\/a>\.<\/strong>$/u,
		)
		expect(format('_New_ https://instagram.com/foo_')).toContain(
			'href="https://instagram.com/foo_"',
		)
		expect(format('https://instagram.com/_foo_')).toContain('href="https://instagram.com/_foo_"')
	})

	it('badges YouTube links and points them at this instance', () => {
		expect(
			[
				'https://www.youtube.com/watch?v=abc',
				'https://youtu.be/abc',
				'https://www.youtube.com/shorts/abc',
				'https://www.youtube.com/playlist?list=PL1',
				'https://www.youtube.com/@some.handle',
				'https://www.youtube.com/channel/UC123',
				'https://www.youtube.com/redirect?q=https%3A%2F%2Fyoutu.be%2Fabc',
			].map((url) => {
				const { href, internal, label } = describeLink(url)

				return [href, internal, label]
			}),
		).toEqual([
			['/watch?v=abc', true, 'Video'],
			['/watch?v=abc', true, 'Video'],
			['/watch?v=abc', true, 'Video'],
			['/playlist?list=PL1', true, 'Playlist'],
			['/@some.handle', true, '@some.handle'],
			['/channel/UC123', true, 'Channel'],
			['/watch?v=abc', true, 'Video'],
		])

		const html = format('https://youtu.be/abc')

		expect(html).toContain('class="badge ')
		expect(html).toContain('<svg')
		expect(html).not.toContain('target=')
	})

	it('badges known services with their logo and account', () => {
		const html = format('https://www.instagram.com/foo/')

		expect(html).toContain('style="--logo:url(&quot;/logos/instagram.svg&quot;)"')
		expect(html).toContain('>Instagram · foo</span>')
		expect(html).toContain('rel="noreferrer noopener nofollow" target="_blank"')
	})

	it('badges a fediverse profile with its host', () => {
		expect(describeLink('https://mastodon.example/@foo')).toMatchObject({
			badge: true,
			label: 'mastodon.example · @foo',
		})
	})
})
