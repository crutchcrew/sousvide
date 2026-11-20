import { describe, expect, it } from 'bun:test'

import { eq } from 'drizzle-orm'

import { channelFactory, channelInfoFactory } from '#tests/factories/channel'
import { lockupVideoFactory, uploadFactory, videoFactory } from '#tests/factories/video'
import { createTestDb } from '#tests/setup/db'

import { uploadToVideoInfo } from './channel'
import { videosTable } from './db/schema/youtube'
import { upsertVideo } from './library'
import { fromDbRow, fromLockupVideo, fromUpload } from './video-card'

const { db } = createTestDb()

// ---------------------------------------------------------------------------
// fromUpload
// ---------------------------------------------------------------------------

const baseChannel = channelInfoFactory.build({ displayName: 'Base channel' })

const baseChannelFactory = channelInfoFactory.params(baseChannel)

const baseUploadFactory = uploadFactory.params({
	channelId: baseChannel.id,
	channelTitle: baseChannel.displayName,
})

// ---------------------------------------------------------------------------
// fromLockupVideo
// ---------------------------------------------------------------------------

const baseLockupFactory = lockupVideoFactory.params({
	type: 'video',
	durationSeconds: null,
	scheduledAt: null,
	membersOnly: false,
})

describe('video cards', () => {
	it('upload start time survives DB upserts and maps back to a live card', () => {
		const startedAt = Date.UTC(2026, 9, 14, 12)
		const upload = uploadFactory.build({ type: 'livestream', startedAt })
		const info = uploadToVideoInfo(upload)
		expect(info.startedAt).toEqual(new Date(startedAt))
		upsertVideo(info, db)
		upsertVideo(uploadToVideoInfo({ ...upload, startedAt: undefined }), db)
		const row = db.select().from(videosTable).where(eq(videosTable.id, upload.id)).get()

		if (!row) {
			throw new Error('Missing persisted live video')
		}

		expect(fromDbRow(row).startedAt).toBe(startedAt)
		const changedStart = new Date(startedAt + 1000)
		upsertVideo({ ...info, startedAt: changedStart }, db)
		expect(db.select().from(videosTable).where(eq(videosTable.id, upload.id)).get()).toMatchObject({
			startedAt: changedStart,
		})
		upsertVideo({ ...info, startedAt: null }, db)
		expect(db.select().from(videosTable).where(eq(videosTable.id, upload.id)).get()).toMatchObject({
			startedAt: null,
		})
	})

	describe('fromUpload', () => {
		it('maps basic fields', () => {
			const testUpload = baseUploadFactory.build({ title: 'Test upload' })
			const card = fromUpload(testUpload, baseChannel)

			expect(card).toMatchObject({
				id: testUpload.id,
				title: testUpload.title,
				views: testUpload.views,
				publishedAt: testUpload.uploadedAt,
				type: testUpload.type,
				duration: null,
				scheduledAt: null,
				membersOnly: false,
			})
		})

		it('vod type passes through', () => {
			const card = fromUpload(baseUploadFactory.build({ type: 'vod' }), baseChannel)
			expect(card.type).toBe('vod')
		})

		it('channel without avatar preserves displayName', () => {
			const card = fromUpload(
				baseUploadFactory.build(),
				baseChannelFactory.build({ displayName: 'Linus Tech Tips', avatarUrl: null }),
			)

			expect(card.channel).toMatchObject({ avatarUrl: null, displayName: 'Linus Tech Tips' })
		})

		it('channel with avatar passes avatarUrl through proxy', () => {
			const card = fromUpload(
				baseUploadFactory.build(),
				baseChannelFactory.build({
					displayName: 'Linus Tech Tips',
					avatarUrl: 'https://yt3.ggpht.com/avatar.jpg',
				}),
			)
			// `userPictureUrl` wraps the Google URL through /img proxy

			expect(card.channel).toMatchObject({
				// oxlint-disable-next-line eslint/require-unicode-regexp, typescript/no-unsafe-assignment
				avatarUrl: expect.stringMatching(/^.+$/),
				displayName: 'Linus Tech Tips',
			})
		})

		it('long title preserved in full', () => {
			const longTitle = 'A'.repeat(300)
			const card = fromUpload(baseUploadFactory.build({ title: longTitle }), baseChannel)
			expect(card.title).toBe(longTitle)
		})

		it('startedAt is null when not set on upload', () => {
			const card = fromUpload(baseUploadFactory.build(), baseChannel)
			expect(card.startedAt).toBeNull()
		})

		it('startedAt passes through for enriched live upload', () => {
			const startMs = Date.UTC(2026, 8, 26, 17, 43, 38)

			const card = fromUpload(
				baseUploadFactory.build({ type: 'livestream', uploadedAt: null, startedAt: startMs }),
				baseChannel,
			)

			expect(card.startedAt).toBe(startMs)
		})
	})

	describe('fromLockupVideo', () => {
		it('maps basic fields', () => {
			const testLockupVideo = baseLockupFactory.build({ title: 'Test lockup video' })
			const card = fromLockupVideo(testLockupVideo)

			expect(card).toMatchObject({
				id: testLockupVideo.id,
				title: testLockupVideo.title,
				views: testLockupVideo.views,
				publishedAt: testLockupVideo.uploadedAt,
				type: testLockupVideo.type,
				duration: null,
				scheduledAt: null,
				membersOnly: false,
			})
		})

		it('null channelId and handle are passed through', () => {
			const card = fromLockupVideo(
				baseLockupFactory.build({ channelId: null, channelHandle: null }),
			)

			expect(card.channel).toMatchObject({ id: null, handle: null })
		})

		it('no avatar preserves channelName as displayName', () => {
			const card = fromLockupVideo(
				baseLockupFactory.build({ avatarUrl: null, channelName: 'Rick Astley' }),
			)

			expect(card.channel).toMatchObject({ avatarUrl: null, displayName: 'Rick Astley' })
		})

		it('null channelName produces empty displayName', () => {
			const card = fromLockupVideo(baseLockupFactory.build({ channelName: null }))

			expect(card.channel).toMatchObject({ displayName: '' })
		})

		it('null uploadedAt preserved as null publishedAt', () => {
			const card = fromLockupVideo(baseLockupFactory.build({ uploadedAt: null }))
			expect(card.publishedAt).toBeNull()
		})

		it('very long title preserved', () => {
			const longTitle = 'B'.repeat(300)
			const card = fromLockupVideo(baseLockupFactory.build({ title: longTitle }))
			expect(card.title).toBe(longTitle)
		})

		it('vod type passes through', () => {
			const card = fromLockupVideo(baseLockupFactory.build({ type: 'vod' }))
			expect(card.type).toBe('vod')
		})

		it('durationSeconds passes through as duration', () => {
			const card = fromLockupVideo(baseLockupFactory.build({ durationSeconds: 180 }))
			expect(card.duration).toBe(180)
		})

		it('scheduledAt passes through', () => {
			const card = fromLockupVideo(baseLockupFactory.build({ scheduledAt: 1_803_081_600_000 }))
			expect(card.scheduledAt).toBe(1_803_081_600_000)
		})

		it('membersOnly passes through', () => {
			const card = fromLockupVideo(baseLockupFactory.build({ membersOnly: true }))
			expect(card.membersOnly).toBe(true)
		})
	})

	// ---------------------------------------------------------------------------
	// fromDbRow
	// ---------------------------------------------------------------------------

	describe('fromDbRow', () => {
		const baseRowFactory = videoFactory.params({
			channelId: baseChannel.id,
			duration: 213,
			publishedAt: new Date(Date.UTC(2026, 0, 1)),
		})

		it('maps type and duration from DB row', () => {
			const testVideo = baseRowFactory.build({ title: 'Test video' })
			const card = fromDbRow(testVideo)

			expect(card).toMatchObject({
				type: testVideo.type,
				duration: testVideo.duration,
				// oxlint-disable-next-line typescript/no-non-null-assertion
				publishedAt: testVideo.publishedAt!.getTime(),
				membersOnly: false,
			})
		})

		it('short type passes through', () => {
			const card = fromDbRow(baseRowFactory.build({ type: 'short' }))
			expect(card.type).toBe('short')
		})

		it('no channel row: empty displayName', () => {
			const card = fromDbRow(baseRowFactory.build())

			expect(card.channel).toMatchObject({ displayName: '', avatarUrl: null })
		})

		it('with channel row: displayName from channel title', () => {
			const rickAstleyChannel = channelFactory.build({
				id: baseChannel.id,
				title: 'Rick Astley',
				handle: 'rickastley',
				avatarUrl: null,
			})

			const card = fromDbRow(baseRowFactory.build(), rickAstleyChannel)

			expect(card.channel).toMatchObject({
				displayName: rickAstleyChannel.title,
				handle: rickAstleyChannel.handle,
			})
		})
	})
})
