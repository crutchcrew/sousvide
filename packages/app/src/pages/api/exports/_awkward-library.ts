import { db } from '#/server/db'
import { systemPlaylistId } from '#/server/db/schema/library'
import { channelFactory } from '#tests/factories/channel'
import { playlistFactory } from '#tests/factories/playlist'
import { subscriptionFactory } from '#tests/factories/subscription'
import { videoFactory } from '#tests/factories/video'

import { fill } from './_fixtures'

/** Titles that break a line, a cell or a path, and pairs that some file or app takes for one. */
export const TITLES = [
	'Soups, stews & “more”',
	'Say "cheese", please',
	'Line one\nline two',
	'Рецепты 🍲',
	'AC/DC',
	'AC:DC',
	'.hidden',
	'Mix',
	' Mix ',
	'Favorites',
	'Favorites (2)',
	'Watch Later',
	'liked videos',
]

/** A video id YouTube could give out: the last character of one is never just any. New in each run, as the database stays. */
export function newVideoId(): string {
	return `${crypto.randomUUID().replaceAll('-', '').slice(0, 10)}A`
}

/** A channel id, new in each run. */
export function newChannelId(): string {
	return `UC${crypto.randomUUID().replaceAll('-', '').slice(0, 22)}`
}

/**
 * A library of names and gaps that are hard to write to a file: a playlist for each of `TITLES`, one
 * without videos, and videos whose title, channel or length is unknown. Times have milliseconds.
 */
// oxlint-disable-next-line typescript/explicit-module-boundary-types -- the factories are the types; specs only compare the rows
export async function seedAwkward(userId: string) {
	const channel = await channelFactory
		.transient({ db })
		.create({ id: newChannelId(), title: 'Pots, "pans"\n& 🍲' })

	await subscriptionFactory.transient({ db }).create({ userId, channelId: channel.id })

	const known = await videoFactory.transient({ db }).create({
		id: newVideoId(),
		title: 'Stir, "fold"\n🍲',
		channelId: channel.id,
		// A length from a player: the column takes a fraction.
		duration: 90.4,
	})

	const unknown = await videoFactory.transient({ db }).create({ id: newVideoId() })

	const orphan = await videoFactory
		.transient({ db })
		.create({ id: newVideoId(), title: 'No channel' })

	for (const [index, title] of TITLES.entries()) {
		// oxlint-disable-next-line eslint/no-await-in-loop -- the order they are made in is their order in a file
		const { id } = await playlistFactory.transient({ db }).create({
			id: crypto.randomUUID(),
			userId,
			title,
			description: 'One, "two"\nthree',
			privacy: 'unlisted',
			createdAt: new Date(1_700_000_000_000 + index * 1000),
			updatedAt: new Date(1_700_000_500_000),
		})

		fill(id, [
			{ id: known.id, at: 1_700_000_002_345 },
			{ id: unknown.id, at: 1_700_000_001_000 },
		])
	}

	await playlistFactory.transient({ db }).create({
		id: crypto.randomUUID(),
		userId,
		title: 'Empty',
		createdAt: new Date(1_700_000_100_000),
	})

	fill(systemPlaylistId(userId, 'watch_later'), [{ id: orphan.id, at: 1_700_000_003_000 }])
	fill(systemPlaylistId(userId, 'liked'), [{ id: known.id, at: 1_700_000_004_000 }])
	fill(systemPlaylistId(userId, 'history'), [
		{ id: unknown.id, at: 1_700_000_007_000 },
		{ id: known.id, at: 1_700_000_006_789, progress: 45.25, progressAt: 1_700_000_006_800 },
		{ id: orphan.id, at: 1_700_000_005_000 },
	])

	return { channel, known, unknown, orphan }
}
