import { faker } from '@faker-js/faker'
import { Factory } from 'fishery'

import type { Upload } from '#/server/channel'
import { videosTable } from '#/server/db/schema/youtube'
import type { VideoInfo as LibraryVideoInfo } from '#/server/library'
import type { RelatedVideo, VideoInfo } from '#/server/video'
import type { LockupVideo } from '#/server/youtube'

import type { DbFactoryParams } from './db'

// Rows default to stubs; populated videos override their fetched metadata.
export const videoFactory = Factory.define<
	typeof videosTable.$inferSelect,
	DbFactoryParams<typeof videosTable.$inferSelect>
>(({ sequence, transientParams, onCreate }) => {
	onCreate((row) => {
		const { db } = transientParams

		if (!db) {
			throw new Error('videoFactory.create requires a db transient')
		}

		return db.insert(videosTable).values(row).returning().get()
	})

	return {
		id: `${sequence}`.padStart(11, '0'),
		channelId: null,
		title: null,
		duration: null,
		views: null,
		type: 'video',
		publishedAt: null,
		scheduledAt: null,
		startedAt: null,
		membersOnly: false,
		unavailable: false,
		unlisted: false,
		updatedAt: null,

		...transientParams.attributes?.(sequence),
	}
})

export const videoInfoFactory = Factory.define<VideoInfo>(({ sequence }) => ({
	id: `${sequence}`.padStart(11, '0'),
	title: faker.lorem.sentence(),
	description: '',
	duration: 100,
	views: 0,
	channelId: `UC${`${sequence}`.padStart(22, '0')}`,
	channelName: faker.company.name(),
	isLive: false,
	type: 'video',
	scheduledAt: null,
	publishedAt: Date.UTC(2026, 0, 1) + sequence,
	publishedDayOnly: false,
	likeCount: null,
	membersOnly: false,
	unlisted: false,
	startedAt: null,
	genre: null,
	license: null,
	familySafe: null,
	aiLabel: false,
}))

export const libraryVideoInfoFactory = Factory.define<LibraryVideoInfo>(({ sequence }) => ({
	id: `${sequence}`.padStart(11, '0'),
	title: faker.lorem.sentence(),
	channelId: `UC${`${sequence}`.padStart(22, '0')}`,
}))

export const uploadFactory = Factory.define<Upload>(({ sequence }) => ({
	id: `${sequence}`.padStart(11, '0'),
	channelId: `UC${`${sequence}`.padStart(22, '0')}`,
	channelTitle: faker.company.name(),
	title: faker.lorem.sentence(),
	type: 'video',
	typeConfirmed: true,
	membersOnly: false,
	durationSeconds: null,
	scheduledAt: null,
	views: 0,
	uploadedAt: Date.UTC(2026, 0, 1) + sequence,
	dateExact: true,
}))

export const lockupVideoFactory = Factory.define<LockupVideo>(({ sequence }) => ({
	id: `${sequence}`.padStart(11, '0'),
	title: faker.lorem.sentence(),
	type: 'video',
	membersOnly: false,
	durationSeconds: null,
	scheduledAt: null,
	views: 0,
	uploadedAt: Date.UTC(2026, 0, 1) + sequence,
	channelId: `UC${`${sequence}`.padStart(22, '0')}`,
	channelName: faker.company.name(),
	channelHandle: null,
	avatarUrl: null,
}))

export const relatedVideoFactory = Factory.define<RelatedVideo>(({ sequence }) => ({
	...lockupVideoFactory.build(),
	id: `${sequence}`.padStart(11, '0'),
	uploadedAt: Date.UTC(2026, 0, 1) + sequence,
	channelId: `UC${`${sequence}`.padStart(22, '0')}`,
	channelName: faker.company.name(),
}))
