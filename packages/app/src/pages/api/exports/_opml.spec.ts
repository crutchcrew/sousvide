import { describe, expect, it } from 'bun:test'

import { SyntaxValidator } from 'fast-xml-validator'

import { parseExport } from '#/features/import/server/formats/detect'
import { db } from '#/server/db'
import { subscriptionsTable } from '#/server/db/schema/library'
import { channelsTable } from '#/server/db/schema/youtube'
import type { User } from '#/server/user'

import { newUser } from '../imports/_fixtures'
import { exported } from './_fixtures'

function channelId(prefix: string, n: number): string {
	return `UC${prefix}${`${n}`.padStart(22 - prefix.length, '0')}`
}

/** Subscribes the user to a new channel per title, in this order. */
function subscribe(user: User, prefix: string, titles: string[]): void {
	const channels = titles.map((title, n) => ({ id: channelId(prefix, n), title }))
	db.insert(channelsTable).values(channels).onConflictDoNothing().run()
	db.insert(subscriptionsTable)
		.values(
			channels.map(({ id }, n) => ({ userId: user.id, channelId: id, createdAt: new Date(n) })),
		)
		.run()
}

async function opml(user: User): Promise<string> {
	const response = await exported(user, 'opml')

	return response.text()
}

describe('OPML export', () => {
	it('is the file other apps export, named for what is in it', async () => {
		const user = await newUser()
		subscribe(user, 'one', ['Kitchen'])

		const response = await exported(user, 'opml')

		expect(response.headers.get('Content-Type')).toBe('text/x-opml; charset=utf-8')
		expect(response.headers.get('Content-Disposition')).toMatch(
			/filename="sousvide-subscriptions-\d{4}-\d{2}-\d{2}\.opml"$/u,
		)
		expect(await response.text()).toBe(
			`<opml version="1.1"><body><outline text="Subscriptions" title="Subscriptions">
<outline text="Kitchen" title="Kitchen" type="rss" xmlUrl="https://www.youtube.com/feeds/videos.xml?channel_id=${channelId('one', 0)}"/>
</outline></body></opml>
`,
		)
	})

	it('holds any title: markup is escaped, and what XML has no place for is dropped', async () => {
		const user = await newUser()

		subscribe(user, 'title', [
			'<b> "R&B" & \'more\' &amp;',
			'Супы 🍲',
			'a\u0000b\u000Bc\uFFFFd\ne\tf',
			'\uFFFE',
		])

		const xml = await opml(user)
		const { subscriptions } = await parseExport(new TextEncoder().encode(xml))

		expect(() => SyntaxValidator.validate(xml)).not.toThrow()
		expect(xml.match(/<outline\b[^>]*>/gu)).toHaveLength(5)
		expect(subscriptions).toEqual({
			items: [
				{ channelId: channelId('title', 0), title: '<b> "R&B" & \'more\' &amp;' },
				{ channelId: channelId('title', 1), title: 'Супы 🍲' },
				{ channelId: channelId('title', 2), title: 'abcd e f' },
				{ channelId: channelId('title', 3), title: channelId('title', 3) },
			],
			skipped: 0,
		})
	})

	it('reads back a long list whole, and an empty one as a valid file', async () => {
		const [many, none] = await Promise.all([newUser(), newUser()])
		const titles = Array.from({ length: 2500 }, (_, n) => `Salt & pepper ${n}`)
		subscribe(many, 'many', titles)

		const { subscriptions } = await parseExport(new TextEncoder().encode(await opml(many)))
		const empty = await opml(none)

		expect(subscriptions.items.map(({ title }) => title)).toEqual(titles)
		expect(() => SyntaxValidator.validate(empty)).not.toThrow()
	})

	it('refuses anything but subscriptions, with the reason', async () => {
		const response = await exported(await newUser(), 'opml', 'subscriptions,playlists')

		expect(response.status).toBe(400)
		expect(await response.json()).toEqual({
			error: { code: 'UNSUPPORTED_TYPE', message: 'An OPML file has only subscriptions.' },
		})
	})
})
