// oxlint-disable eslint/max-lines

import { Database } from 'bun:sqlite'
import { beforeAll, describe, expect, it, mock, spyOn } from 'bun:test'
import path from 'node:path'

import { eq } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/bun-sqlite'
import { migrate } from 'drizzle-orm/bun-sqlite/migrator'
import { Utils, YTNodes, type Innertube, type YT } from 'youtubei.js'

import { aislistChannelRowFactory } from '#tests/factories/aislist'
import { relatedVideoFactory, videoInfoFactory } from '#tests/factories/video'
import { youtubeBasicInfoFactory, youtubePlayerInfoFactory } from '#tests/factories/youtube'
import { createTestDb } from '#tests/setup/db'

import { clearAislistCache } from './aislist'
import { cached } from './cache'
import { channelsTable, videoDetailsTable, videosTable } from './db/schema/youtube'
import {
	fillVideo,
	getRelatedVideos,
	getVideoInfo,
	isUnavailableInfo,
	readFreshVideo,
	UnavailableVideoError,
	videoInfoToLibraryVideoInfo,
	videoTypeFromBasicInfo,
	type RelatedVideo,
	type VideoInfo,
} from './video'
import { onVideoFetched } from './video-fetched'
import * as youtubeModule from './youtube'
import { YoutubeBlockedError } from './youtube'
import * as rotation from './youtube-proxy-rotation'

function stubBasicInfo(info: YT.VideoInfo) {
	/* Only getBasicInfo is exercised; the shared client never reaches the network. */
	const stub = {
		// oxlint-disable-next-line typescript/promise-function-async -- A resolved stub; async would need an await.
		getBasicInfo: () => Promise.resolve(info),
	}

	// oxlint-disable-next-line typescript/no-unsafe-type-assertion, anti-slop/no-chained-type-assertions, anti-slop/require-safety-comment-for-type-assertion -- The stub implements the only client method used by this path.
	const client = stub as unknown as Innertube

	return spyOn(youtubeModule, 'youtube').mockResolvedValue(client)
}

function stubSequence(...infos: ReturnType<typeof youtubePlayerInfoFactory.build>[]) {
	const getBasicInfo = mock(async () => infos.shift())
	// oxlint-disable-next-line typescript/no-unsafe-type-assertion, anti-slop/no-chained-type-assertions, anti-slop/require-safety-comment-for-type-assertion -- The stub implements the only client method used by this path.
	const client = { getBasicInfo } as unknown as Innertube
	const spy = spyOn(youtubeModule, 'youtube').mockResolvedValue(client)

	return { getBasicInfo, spy }
}

function signInRequired(reason: string) {
	const info = youtubePlayerInfoFactory.build({
		playability_status: { status: 'LOGIN_REQUIRED', reason },
	})

	info.basic_info.id = undefined
	info.basic_info.channel = null

	return info
}

function botCheck() {
	return signInRequired('Sign in to confirm you’re not a bot')
}

function stubBasicInfoFailure(error: Error) {
	const stub = {
		// oxlint-disable-next-line typescript/promise-function-async -- A rejecting stub; async would need an await.
		getBasicInfo: () => Promise.reject(error),
	}

	// oxlint-disable-next-line typescript/no-unsafe-type-assertion, anti-slop/no-chained-type-assertions, anti-slop/require-safety-comment-for-type-assertion -- The stub implements the only client method used by this path.
	const client = stub as unknown as Innertube

	return spyOn(youtubeModule, 'youtube').mockResolvedValue(client)
}

// ---------------------------------------------------------------------------
// Generated player inputs
// ---------------------------------------------------------------------------

const basicInfoCases = {
	video: {},
	short: {},
	livestream: { is_live: true, is_live_content: true },
	upcoming: {
		is_upcoming: true,
		is_live_content: true,
		start_timestamp: '2027-02-20T00:00:00.000Z',
	},
	vod: { is_live_content: true },
	station: { is_live: true, is_live_content: true },
	'members-only': {},
}

type BasicInfoCase = keyof typeof basicInfoCases

// oxlint-disable-next-line anti-slop/no-unsafe-dictionary-type
async function loadBasicInfo(caseName: BasicInfoCase): Promise<Record<string, unknown>> {
	return youtubeBasicInfoFactory.transient(basicInfoCases[caseName]).build()
}

async function loadVideoInfo(caseName: 'members-only' | 'video') {
	const params =
		caseName === 'members-only'
			? {
					videoId: 'hPWDjkoiwUU',
					title: 'A members-only test video',
					membersOnly: true,
					omitViewCount: true,
				}
			: { videoId: 'DLOQOUWmRpI', title: 'A regular test video' }

	return youtubePlayerInfoFactory.transient(params).build()
}

/** A station on the `getVideoInfo` specs' channel, broadcasting or not. */
function station(videoId: string, isLive: boolean): VideoInfo {
	return videoInfoFactory.build({
		id: videoId,
		channelId: 'UCgvitest',
		channelName: 'GVI Test Channel',
		type: 'station',
		isLive,
	})
}

// ---------------------------------------------------------------------------
// videoTypeFromBasicInfo
// ---------------------------------------------------------------------------

describe('video', () => {
	describe('videoTypeFromBasicInfo', () => {
		it('ordinary video metadata -> video', async () => {
			expect(videoTypeFromBasicInfo(await loadBasicInfo('video'))).toBe('video')
		})

		it('short metadata -> video (player cannot distinguish shorts)', async () => {
			// A short's player response is identical to a normal video; the caller
			// (library.ts FND-4) must keep 'short' as a sticky type.
			expect(videoTypeFromBasicInfo(await loadBasicInfo('short'))).toBe('video')
		})

		it('live metadata -> livestream', async () => {
			expect(videoTypeFromBasicInfo(await loadBasicInfo('livestream'))).toBe('livestream')
		})

		it('upcoming metadata -> livestream', async () => {
			expect(videoTypeFromBasicInfo(await loadBasicInfo('upcoming'))).toBe('livestream')
		})

		it('completed live metadata -> vod', async () => {
			expect(videoTypeFromBasicInfo(await loadBasicInfo('vod'))).toBe('vod')
		})

		it('station metadata -> livestream (station reports as a live stream in the player)', async () => {
			expect(videoTypeFromBasicInfo(await loadBasicInfo('station'))).toBe('livestream')
		})

		it('members-only metadata -> video', async () => {
			// Members-only videos are ordinary videos from the player's perspective
			expect(videoTypeFromBasicInfo(await loadBasicInfo('members-only'))).toBe('video')
		})
	})

	// ---------------------------------------------------------------------------
	// NaN view_count guard (members-only)
	// ---------------------------------------------------------------------------

	describe('members-only player response', () => {
		it('view_count is NaN when the members-only player response omits it', async () => {
			const info = await loadVideoInfo('members-only')
			// Confirm the guard is needed: basic_info.view_count is NaN here.
			expect(Number.isNaN(info.basic_info.view_count)).toBe(true)
		})

		it('Number.isFinite guard converts NaN to 0', () => {
			// oxlint-disable-next-line anti-slop/require-safety-comment-for-type-assertion
			const count = Number.NaN as number | undefined
			const result = Number.isFinite(count) ? (count ?? 0) : 0
			expect(result).toBe(0)
		})
	})

	// ---------------------------------------------------------------------------
	// offer_id check (membersOnly detection)
	// ---------------------------------------------------------------------------

	describe('members-only offer_id', () => {
		it('error_screen is PlayerLegacyDesktopYpcOffer with offer_id sponsors_only_video', async () => {
			const info = await loadVideoInfo('members-only')
			const errorScreen = info.playability_status?.error_screen
			expect(errorScreen?.is(YTNodes.PlayerLegacyDesktopYpcOffer)).toBe(true)
			const offer = errorScreen?.as(YTNodes.PlayerLegacyDesktopYpcOffer)
			expect(offer?.offer_id).toBe('sponsors_only_video')
		})

		it('regular video has no PlayerLegacyDesktopYpcOffer error_screen', async () => {
			const info = await loadVideoInfo('video')
			expect(info.playability_status?.status).toBe('OK')
			const errorScreen = info.playability_status?.error_screen
			expect(errorScreen?.is(YTNodes.PlayerLegacyDesktopYpcOffer)).toBeFalsy()
		})
	})

	// ---------------------------------------------------------------------------
	// scheduledAt from upcoming player metadata
	// ---------------------------------------------------------------------------

	describe('scheduledAt from upcoming player metadata', () => {
		it('upcoming start_timestamp maps to epoch ms 1803081600000', async () => {
			// `start_timestamp=1803081600` is 2027-02-20T00:00:00Z.
			const b = await loadBasicInfo('upcoming')
			// oxlint-disable-next-line typescript/no-unsafe-type-assertion, anti-slop/require-safety-comment-for-type-assertion
			const startDate = b.start_timestamp as string
			const ms = new Date(startDate).getTime()
			expect(ms).toBe(1_803_081_600_000)
		})
	})

	// ---------------------------------------------------------------------------
	// isUnavailableInfo
	// ---------------------------------------------------------------------------

	describe('isUnavailableInfo', () => {
		it('no id and no channel, status ERROR -> unavailable', () => {
			expect(isUnavailableInfo({}, 'ERROR')).toBe(true)
		})

		it('id but no channel, status ERROR -> unavailable', () => {
			expect(isUnavailableInfo({ id: 'abc' }, 'ERROR')).toBe(true)
		})

		it('id and channel present, status ERROR -> available', () => {
			expect(isUnavailableInfo({ id: 'abc', channel: { id: 'UCabc', name: 'x' } }, 'ERROR')).toBe(
				false,
			)
		})

		it('no id and no channel, status LOGIN_REQUIRED (bot check) -> not unavailable', () => {
			/* Only ERROR means the video is gone; bot checks must not mark it unavailable. */
			expect(isUnavailableInfo({}, 'LOGIN_REQUIRED')).toBe(false)
		})

		it('no id and no channel, status undefined -> not unavailable', () => {
			// oxlint-disable-next-line unicorn/no-useless-undefined
			expect(isUnavailableInfo({}, undefined)).toBe(false)
		})
	})

	// ---------------------------------------------------------------------------
	// videoInfoToLibraryVideoInfo (VideoInfo -> library.ts VideoInfo mapper)
	// ---------------------------------------------------------------------------

	describe('videoInfoToLibraryVideoInfo', () => {
		// oxlint-disable-next-line unicorn/consistent-function-scoping
		function makeInfo(overrides: Partial<VideoInfo> = {}): VideoInfo {
			return {
				id: 'aaaaaaaaaaa',
				title: 'A video',
				description: 'desc',
				duration: 120,
				views: 10,
				channelId: 'UCtest',
				channelName: 'Test Channel',
				isLive: false,
				type: 'video',
				scheduledAt: null,
				publishedAt: Date.UTC(2026, 0, 1),
				publishedDayOnly: false,
				likeCount: null,
				membersOnly: false,
				unlisted: false,
				startedAt: null,
				genre: null,
				license: null,
				familySafe: null,
				aiLabel: false,
				...overrides,
			}
		}

		it('maps channelName -> channelTitle and epoch ms -> Date', () => {
			const info = videoInfoToLibraryVideoInfo(makeInfo())
			expect(info.channelTitle).toBe('Test Channel')
			expect(info.publishedAt).toEqual(new Date(Date.UTC(2026, 0, 1)))
			expect(info.type).toBe('video')
		})

		it('membersOnly carries through', () => {
			const info = videoInfoToLibraryVideoInfo(makeInfo({ membersOnly: true }))
			expect(info.membersOnly).toBe(true)
		})
	})

	// ---------------------------------------------------------------------------
	// getVideoInfo: DB freshness, fetch-and-persist, unavailable and members-only paths
	// ---------------------------------------------------------------------------

	describe('getVideoInfo', () => {
		const MIGRATIONS_PATH = path.join(import.meta.dir, '../db/migrations')
		let sqlite: Database
		let testDb: ReturnType<typeof drizzle>

		beforeAll(() => {
			sqlite = new Database(':memory:')
			sqlite.run('PRAGMA journal_mode = WAL;')
			testDb = drizzle({ client: sqlite })
			migrate(testDb, { migrationsFolder: MIGRATIONS_PATH })
			sqlite.run('PRAGMA foreign_keys = ON;')
			testDb.insert(channelsTable).values({ id: 'UCgvitest', title: 'GVI Test Channel' }).run()
		})

		/** What `getVideoInfo` rejects with when `getBasicInfo` throws, and the known row afterwards. */
		async function basicInfoFailure(videoId: string, thrown: Error) {
			testDb.insert(videosTable).values({ id: videoId, title: 'Known video' }).run()

			const spy = stubBasicInfoFailure(thrown)

			try {
				const rejection = await getVideoInfo(videoId, { db: testDb }).catch((error) => error)
				const [row] = testDb.select().from(videosTable).where(eq(videosTable.id, videoId)).all()

				return { error: rejection, row }
			} finally {
				spy.mockRestore()
			}
		}

		// oxlint-disable-next-line typescript/promise-function-async, unicorn/consistent-function-scoping
		function failingFetch(): Promise<VideoInfo> {
			throw new Error('fetchFromYoutube should not have been called')
		}

		it('a fresh video_details row is served from the DB without fetching', async () => {
			const videoId = 'freshVideo1'
			testDb
				.insert(videosTable)
				.values({
					id: videoId,
					channelId: 'UCgvitest',
					title: 'Fresh video',
					type: 'video',
					duration: 42,
					views: 7,
					updatedAt: new Date(),
				})
				.run()
			testDb
				.insert(videoDetailsTable)
				.values({ videoId, description: 'a fresh description', fetchedAt: new Date() })
				.run()

			const info = await getVideoInfo(videoId, { db: testDb, fetchFromYoutube: failingFetch })
			expect(info.title).toBe('Fresh video')
			expect(info.description).toBe('a fresh description')
			expect(info.channelName).toBe('GVI Test Channel')
		})

		it('remembers whether YouTube gave a day or an instant that is midnight in UTC', async () => {
			const midnight = Date.UTC(2026, 2, 6)

			async function read(id: string, publishedDayOnly: boolean) {
				const info = videoInfoFactory.build({ id, publishedAt: midnight, publishedDayOnly })
				await fillVideo(id, { db: testDb, fetch: async () => info })

				return readFreshVideo(id, testDb)
			}

			expect(await read('publishDay1', true)).toMatchObject({ publishedDayOnly: true })
			expect(await read('publishDay2', false)).toMatchObject({ publishedDayOnly: false })

			// The feed then brings the exact time
			testDb
				.update(videosTable)
				.set({ publishedAt: new Date(midnight + 1000) })
				.where(eq(videosTable.id, 'publishDay1'))
				.run()
			expect(await readFreshVideo('publishDay1', testDb)).toMatchObject({
				publishedDayOnly: false,
			})
		})

		it('keeps what it knew about the publish date when a refresh brings none', async () => {
			const midnight = Date.UTC(2026, 2, 6)

			async function refresh(id: string) {
				const info = videoInfoFactory.build({ id, publishedAt: null, publishedDayOnly: false })
				await fillVideo(id, { db: testDb, fetch: async () => info })

				return readFreshVideo(id, testDb)
			}

			async function fillThenRefresh(id: string, publishedDayOnly: boolean) {
				const info = videoInfoFactory.build({ id, publishedAt: midnight, publishedDayOnly })
				await fillVideo(id, { db: testDb, fetch: async () => info })

				return refresh(id)
			}

			expect(await fillThenRefresh('datelessDay', true)).toMatchObject({
				publishedAt: midnight,
				publishedDayOnly: true,
			})
			expect(await fillThenRefresh('datelessNow', false)).toMatchObject({
				publishedAt: midnight,
				publishedDayOnly: false,
			})

			// Pruning the cache drops the details and keeps the video
			testDb.delete(videoDetailsTable).where(eq(videoDetailsTable.videoId, 'datelessDay')).run()
			expect(await refresh('datelessDay')).toMatchObject({
				publishedAt: midnight,
				publishedDayOnly: true,
			})

			// A row from before the flag was stored
			testDb
				.insert(videosTable)
				.values({ id: 'datelessOld', channelId: 'UCgvitest', publishedAt: new Date(midnight) })
				.run()
			testDb
				.insert(videoDetailsTable)
				.values({ videoId: 'datelessOld', description: '', info: {}, fetchedAt: new Date(0) })
				.run()
			expect(await refresh('datelessOld')).toMatchObject({
				publishedAt: midnight,
				publishedDayOnly: true,
			})
		})

		it('a stale (or missing) video_details row triggers a fetch and upserts both tables', async () => {
			const videoId = 'staleVideo1'
			testDb
				.insert(videosTable)
				.values({ id: videoId, channelId: 'UCgvitest', title: 'Old title', type: 'video' })
				.run()
			testDb
				.insert(videoDetailsTable)
				.values({
					videoId,
					description: 'stale description',
					// oxlint-disable-next-line eslint/no-inline-comments
					fetchedAt: new Date(Date.now() - 7 * 60 * 60_000), // 7h old > 6h TTL
				})
				.run()

			let calls = 0

			const fetched: VideoInfo = {
				id: videoId,
				title: 'New title',
				description: 'new description',
				duration: 99,
				views: 123,
				channelId: 'UCgvitest',
				channelName: 'GVI Test Channel',
				isLive: false,
				type: 'video',
				scheduledAt: null,
				publishedAt: Date.UTC(2026, 0, 1),
				publishedDayOnly: false,
				likeCount: null,
				membersOnly: false,
				unlisted: false,
				startedAt: null,
				genre: null,
				license: null,
				familySafe: null,
				aiLabel: false,
			}

			const info = await getVideoInfo(videoId, {
				db: testDb,
				fetchFromYoutube: async () => {
					calls += 1

					return fetched
				},
			})

			expect(calls).toBe(1)
			expect(info.title).toBe('New title')

			const row = testDb.select().from(videosTable).where(eq(videosTable.id, videoId)).get()
			expect(row?.title).toBe('New title')

			const details = testDb
				.select()
				.from(videoDetailsTable)
				.where(eq(videoDetailsTable.videoId, videoId))
				.get()

			expect(details?.description).toBe('new description')
		})

		it('tells the fetch listeners after a YouTube fetch but not on a repeat or a database hit', async () => {
			const listener = mock<Parameters<typeof onVideoFetched>[0]>(() => {
				// Only the calls matter.
			})

			onVideoFetched(listener)

			const fetched: VideoInfo = {
				id: 'notifyVid01',
				title: 'Notify',
				description: '',
				duration: 99,
				views: 1,
				channelId: 'UCgvitest',
				channelName: 'GVI Test Channel',
				isLive: true,
				type: 'livestream',
				scheduledAt: null,
				publishedAt: null,
				publishedDayOnly: false,
				likeCount: null,
				membersOnly: false,
				unlisted: false,
				startedAt: null,
				genre: null,
				license: null,
				familySafe: null,
				aiLabel: false,
			}

			// oxlint-disable-next-line typescript/promise-function-async
			function fetchFromYoutube(): Promise<VideoInfo> {
				return Promise.resolve(fetched)
			}

			await getVideoInfo('notifyVid01', { db: testDb, fetchFromYoutube })
			await getVideoInfo('notifyVid01', { db: testDb, fetchFromYoutube })

			expect(listener.mock.calls).toEqual([[{ id: 'notifyVid01', isLive: true }]])
		})

		/** `fillVideo` persists the station while it broadcasts; `getVideoInfo` then answers with `now`. */
		async function readAfterPersisting(videoId: string, now: VideoInfo) {
			await fillVideo(videoId, { db: testDb, fetch: async () => station(videoId, true) })

			let fetches = 0

			const info = await getVideoInfo(videoId, {
				db: testDb,
				fetchFromYoutube: async () => {
					fetches += 1

					return now
				},
			})

			return { info, fetches, fresh: await readFreshVideo(videoId, testDb) }
		}

		it('a station saved broadcasting is still live while it broadcasts', async () => {
			const videoId = 'stationLive'

			const { info, fetches, fresh } = await readAfterPersisting(videoId, station(videoId, true))

			expect({ type: info.type, isLive: info.isLive, fetches, fresh }).toEqual({
				type: 'station',
				isLive: true,
				fetches: 1,
				fresh: null,
			})
		})

		it('a station saved broadcasting is not live once it has gone offline', async () => {
			const videoId = 'stationOff1'

			const { info, fetches } = await readAfterPersisting(videoId, station(videoId, false))

			expect({ type: info.type, isLive: info.isLive, fetches }).toEqual({
				type: 'station',
				isLive: false,
				fetches: 1,
			})
		})

		it('an unavailable fetch marks the existing row unavailable and sets updatedAt', async () => {
			const videoId = 'unavailVid1'
			testDb
				.insert(videosTable)
				.values({ id: videoId, channelId: 'UCgvitest', title: 'Will vanish', type: 'video' })
				.run()
			// No video_details row: this call must go to the (stubbed) network.

			expect(
				await getVideoInfo(videoId, {
					db: testDb,
					// oxlint-disable-next-line typescript/promise-function-async -- A rejecting stub; `async` would need an await.
					fetchFromYoutube() {
						return Promise.reject(new UnavailableVideoError(videoId))
					},
				}).catch((error) => error),
			).toBeInstanceOf(UnavailableVideoError)

			const row = testDb.select().from(videosTable).where(eq(videosTable.id, videoId)).get()
			expect(row?.unavailable).toBe(true)
			expect(row?.updatedAt).not.toBeNull()
		})

		describe('when youtubei.js throws from getBasicInfo', () => {
			it('reports a player status of ERROR as a video that is gone', async () => {
				/* MediaInfo throws for that status, with the status as the error's info. */
				const { error, row } = await basicInfoFailure(
					'goneVideo01',
					new Utils.InnertubeError('This video is unavailable', {
						status: 'ERROR',
						reason: 'This video is unavailable',
					}),
				)

				expect(error).toBeInstanceOf(UnavailableVideoError)
				expect(row).toMatchObject({ unavailable: true })
			})

			it('reports any other failure as it is', async () => {
				const unsupported = new Utils.InnertubeError('Unsupported microformat', { type: 'Unknown' })
				const { error, row } = await basicInfoFailure('oddVideo001', unsupported)

				expect(error).toBe(unsupported)
				expect(row).toMatchObject({ unavailable: false })
			})
		})

		it('a bot check throws YoutubeBlockedError without persisting unavailable metadata', async () => {
			const videoId = 'blockedVid1'
			testDb.insert(videosTable).values({ id: videoId, title: 'Still available' }).run()

			const info = youtubePlayerInfoFactory.build({
				playability_status: {
					status: 'LOGIN_REQUIRED',
					reason: "Sign in to confirm you're not a bot",
				},
			})

			info.basic_info.id = undefined
			info.basic_info.channel = null

			const spy = stubBasicInfo(info)

			try {
				const failure = await getVideoInfo(videoId, { db: testDb }).catch((error) => error)
				expect(failure).toBeInstanceOf(YoutubeBlockedError)
				expect(failure).not.toBeInstanceOf(UnavailableVideoError)
				expect(failure).toMatchObject({ name: 'YoutubeBlockedError' })
				const [row] = testDb.select().from(videosTable).where(eq(videosTable.id, videoId)).all()
				expect(row).toMatchObject({ title: 'Still available', unavailable: false, updatedAt: null })
				expect(
					testDb
						.select()
						.from(videoDetailsTable)
						.where(eq(videoDetailsTable.videoId, videoId))
						.all(),
				).toEqual([])
			} finally {
				spy.mockRestore()
			}
		})

		describe('when a bot check follows a proxy rotation', () => {
			it('retries the fetch once on the new address', async () => {
				const videoId = 'rotatedVid1'
				const request = spyOn(rotation, 'requestProxyRotation').mockResolvedValue(true)

				const { getBasicInfo, spy } = stubSequence(
					botCheck(),
					youtubePlayerInfoFactory.transient({ videoId, title: 'After rotation' }).build({
						basic_info: { channel: { id: 'UCgvitest', name: 'GVI Test Channel' } },
					}),
				)

				try {
					expect(await getVideoInfo(videoId, { db: testDb })).toMatchObject({
						title: 'After rotation',
					})
					expect(getBasicInfo).toHaveBeenCalledTimes(2)
					expect(request).toHaveBeenCalledTimes(1)
				} finally {
					spy.mockRestore()
					request.mockRestore()
				}
			})

			it('retries only once, then reports the bot check', async () => {
				const request = spyOn(rotation, 'requestProxyRotation').mockResolvedValue(true)
				const { getBasicInfo, spy } = stubSequence(botCheck(), botCheck(), botCheck())

				try {
					expect(
						await getVideoInfo('rotatedVid2', { db: testDb }).catch((error) => error),
					).toBeInstanceOf(YoutubeBlockedError)
					expect(getBasicInfo).toHaveBeenCalledTimes(2)
					expect(request).toHaveBeenCalledTimes(1)
				} finally {
					spy.mockRestore()
					request.mockRestore()
				}
			})

			it('stores a private video as gone and leaves the proxy alone, since no address can play it', async () => {
				const request = spyOn(rotation, 'requestProxyRotation').mockResolvedValue(true)
				const { getBasicInfo, spy } = stubSequence(signInRequired('Private video'))
				testDb.insert(videosTable).values({ id: 'privateVid1' }).run()

				try {
					expect(
						await getVideoInfo('privateVid1', { db: testDb }).catch((error) => error),
					).toBeInstanceOf(UnavailableVideoError)
					expect(
						testDb.select().from(videosTable).where(eq(videosTable.id, 'privateVid1')).get(),
					).toMatchObject({ unavailable: true })
					expect(getBasicInfo).toHaveBeenCalledTimes(1)
					expect(request).not.toHaveBeenCalled()
				} finally {
					spy.mockRestore()
					request.mockRestore()
				}
			})

			it('does not retry when the rotation did not happen', async () => {
				const request = spyOn(rotation, 'requestProxyRotation').mockResolvedValue(false)
				const { getBasicInfo, spy } = stubSequence(botCheck())

				try {
					expect(
						await getVideoInfo('rotatedVid3', { db: testDb }).catch((error) => error),
					).toBeInstanceOf(YoutubeBlockedError)
					expect(getBasicInfo).toHaveBeenCalledTimes(1)
				} finally {
					spy.mockRestore()
					request.mockRestore()
				}
			})
		})

		it('an age gate with video details still returns and persists metadata', async () => {
			const videoId = 'ageGateVid1'

			const info = youtubePlayerInfoFactory.transient({ videoId, title: 'Age-gated video' }).build({
				playability_status: { status: 'LOGIN_REQUIRED', reason: 'Sign in to confirm your age' },
				basic_info: { channel: { id: 'UCgvitest', name: 'GVI Test Channel' } },
			})

			const spy = stubBasicInfo(info)

			try {
				expect(await getVideoInfo(videoId, { db: testDb })).toMatchObject({
					id: videoId,
					title: 'Age-gated video',
				})
				const [row] = testDb.select().from(videosTable).where(eq(videosTable.id, videoId)).all()
				expect(row).toMatchObject({ title: 'Age-gated video', unavailable: false })
			} finally {
				spy.mockRestore()
			}
		})

		it.each([
			{ videoId: 'roundedUp01', microformatLengthSeconds: '287', duration: 287 },
			{ videoId: 'roundedUp02', microformatLengthSeconds: undefined, duration: 286 },
			{ videoId: 'roundedUp03', microformatLengthSeconds: '0', duration: 286 },
		])('answers and stores the length a card shows: %p', async (length) => {
			const { videoId, microformatLengthSeconds, duration } = length

			const info = youtubePlayerInfoFactory
				.transient({ videoId, lengthSeconds: '286', microformatLengthSeconds })
				.build({ basic_info: { channel: { id: 'UCgvitest', name: 'GVI Test Channel' } } })

			const spy = stubBasicInfo(info)

			try {
				const answered = await getVideoInfo(videoId, { db: testDb })
				const [row] = testDb.select().from(videosTable).where(eq(videosTable.id, videoId)).all()

				expect([answered.duration, row.duration]).toEqual([duration, duration])
			} finally {
				spy.mockRestore()
			}
		})

		it('replaces a length stored a second short once the details are fetched again', async () => {
			const videoId = 'shortByOne1'

			testDb
				.insert(videosTable)
				.values({ id: videoId, channelId: 'UCgvitest', title: 'Old', type: 'video', duration: 286 })
				.run()

			const info = youtubePlayerInfoFactory
				.transient({ videoId, lengthSeconds: '286', microformatLengthSeconds: '287' })
				.build({ basic_info: { channel: { id: 'UCgvitest', name: 'GVI Test Channel' } } })

			const spy = stubBasicInfo(info)

			try {
				await getVideoInfo(videoId, { db: testDb })
				const [row] = testDb.select().from(videosTable).where(eq(videosTable.id, videoId)).all()

				expect(row.duration).toBe(287)
			} finally {
				spy.mockRestore()
			}
		})

		it('a members-only fetch still persists full metadata', async () => {
			const videoId = 'membersOnl1'

			const fetched: VideoInfo = {
				id: videoId,
				title: 'Members-only video',
				description: 'members-only description',
				duration: 300,
				views: 0,
				channelId: 'UCgvitest',
				channelName: 'GVI Test Channel',
				isLive: false,
				type: 'video',
				scheduledAt: null,
				publishedAt: Date.UTC(2026, 0, 1),
				publishedDayOnly: false,
				likeCount: null,
				membersOnly: true,
				unlisted: false,
				startedAt: null,
				genre: null,
				license: null,
				familySafe: null,
				aiLabel: false,
			}

			const info = await getVideoInfo(videoId, {
				db: testDb,
				fetchFromYoutube: async () => fetched,
			})

			expect(info.membersOnly).toBe(true)

			const row = testDb.select().from(videosTable).where(eq(videosTable.id, videoId)).get()
			expect(row?.membersOnly).toBe(true)
			expect(row?.title).toBe('Members-only video')
		})

		it('a successful fetch clears a previously-set unavailable flag, and the next DB read returns info', async () => {
			const videoId = 'healedVid11'
			testDb
				.insert(videosTable)
				.values({
					id: videoId,
					channelId: 'UCgvitest',
					title: 'Was gone',
					type: 'video',
					unavailable: true,
				})
				.run()
			// No video_details row: readFreshVideo's innerJoin finds nothing, forcing a fetch.

			const fetched: VideoInfo = {
				id: videoId,
				title: 'Back',
				description: 'back description',
				duration: 10,
				views: 5,
				channelId: 'UCgvitest',
				channelName: 'GVI Test Channel',
				isLive: false,
				type: 'video',
				scheduledAt: null,
				publishedAt: Date.UTC(2026, 0, 1),
				publishedDayOnly: false,
				likeCount: null,
				membersOnly: false,
				unlisted: false,
				startedAt: null,
				genre: null,
				license: null,
				familySafe: null,
				aiLabel: false,
			}

			const info = await getVideoInfo(videoId, {
				db: testDb,
				fetchFromYoutube: async () => fetched,
			})

			expect(info.title).toBe('Back')

			const row = testDb.select().from(videosTable).where(eq(videosTable.id, videoId)).get()
			expect(row?.unavailable).toBe(false)

			const fresh = await readFreshVideo(videoId, testDb)
			expect(fresh).not.toBe('unavailable')
			expect(fresh).not.toBeNull()
			// oxlint-disable-next-line typescript/no-unsafe-type-assertion, anti-slop/require-safety-comment-for-type-assertion
			expect((fresh as VideoInfo).title).toBe('Back')
		})
	})

	describe('getRelatedVideos', () => {
		it('leaves videos from AiSList channels out and keeps the cached list whole', async () => {
			const { db } = createTestDb()
			const [kept, listed] = relatedVideoFactory.buildList(2)

			await aislistChannelRowFactory.transient({ db }).create({ channelId: listed.channelId })
			clearAislistCache()
			await cached('video:related:aislistrel1', 60_000, async () => {
				await Promise.resolve()

				return [kept, listed]
			})

			expect(await getRelatedVideos('aislistrel1', db)).toEqual([kept])
			expect(
				await cached<RelatedVideo[]>('video:related:aislistrel1', 60_000, async () => {
					await Promise.resolve()

					return []
				}),
			).toEqual([kept, listed])
		})

		it('keeps videos from AiSList channels when the caller opts out of hiding them', async () => {
			const { db } = createTestDb()
			const [kept, listed] = relatedVideoFactory.buildList(2)

			await aislistChannelRowFactory.transient({ db }).create({ channelId: listed.channelId })
			clearAislistCache()
			await cached('video:related:aislistrel2', 60_000, async () => {
				await Promise.resolve()

				return [kept, listed]
			})

			expect(await getRelatedVideos('aislistrel2', db, { hideAiChannels: false })).toEqual([
				kept,
				listed,
			])
		})
	})
})
