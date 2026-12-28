// oxlint-disable eslint/max-lines

import { Database } from 'bun:sqlite'
import { afterEach, beforeAll, beforeEach, describe, expect, it, mock, spyOn, vi } from 'bun:test'
import path from 'node:path'
import { setImmediate } from 'node:timers'

import { eq } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/bun-sqlite'
import { migrate } from 'drizzle-orm/bun-sqlite/migrator'
import { XMLParser } from 'fast-xml-parser'
import { Parser, Utils } from 'youtubei.js'

import {
	getChannelsInfo,
	getChannelStreams,
	mergeStreamsTypes,
	mergeVideosTab,
	parseRssEntry,
	refreshChannel,
	uploadToVideoInfo,
	upsertChannelRow,
	type ChannelInfo,
	type Upload,
} from '#/server/channel'
import { channelsTable, videoDetailsTable, videosTable } from '#/server/db/schema/youtube'
import { upsertVideo } from '#/server/library'
import { circuitStates } from '#/server/upstream'
import { UnavailableVideoError, type VideoInfo } from '#/server/video'
import * as youtubeModule from '#/server/youtube'
import { parseLockup } from '#/server/youtube'
import { videoInfoFactory } from '#tests/factories/video'
import {
	youtubeLockupFactory,
	youtubePlayerInfoFactory,
	youtubeRssEntryFactory,
} from '#tests/factories/youtube'

import { parseAbout } from './server'

/*
 * A failed upstream call retries once after a 200-600 ms jittered sleep. That timer is scheduled
 * only after the failed fetch has rejected, so let the refresh settle its microtasks first (a
 * macrotask drains them all), then fire whatever it has scheduled.
 */
async function refreshThroughRetry(
	channelId: string,
	options: Parameters<typeof refreshChannel>[1],
): Promise<void> {
	const refreshing = refreshChannel(channelId, options)

	await new Promise((resolve) => {
		setImmediate(resolve)
	})
	vi.runOnlyPendingTimers()
	await refreshing
}

// Reset the shared registry in tests without exposing a production reset API.
function resetCircuits(): void {
	const registry = globalThis.sousvideUpstreamCircuits

	for (const circuit of Object.values(registry ?? {})) {
		Object.assign(circuit, {
			state: 'closed',
			failures: 0,
			openedAt: 0,
			probing: false,
			generation: 0,
		})
	}
}

// ---------------------------------------------------------------------------
// Parser inputs
// ---------------------------------------------------------------------------

const rssCases = {
	short: {
		videoId: 'p-EXFD_DHmc',
		title: 'A test short',
		isShort: true,
	},
	video: {
		videoId: 'DLOQOUWmRpI',
		title: 'A test video',
	},
}

const lockupCases = {
	vod: {
		id: 'Z1sqWFs86uU',
		title: 'A completed test stream',
		durationText: '3:38:11',
		metadataParts: ['Streamed 6 days ago'],
	},
	livestream: {
		id: 'nI725iVsyoQ',
		title: 'A live test stream',
		live: true,
	},
	upcoming: {
		id: 'V-yY8Q3hdgc',
		title: 'An upcoming test stream',
		metadataParts: ['Scheduled for 2/20/27, 12:00 AM'],
	},
}

type TabLoader = () => Promise<{ videos: unknown[] }>

type ChannelLoader = () => Promise<object>

type PlayerLoader = (id: string) => Promise<object>

const xmlParser = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: '@' })

// oxlint-disable-next-line anti-slop/no-unsafe-dictionary-type
function loadRssEntry(caseName: keyof typeof rssCases): Record<string, unknown> {
	const rssXml = youtubeRssEntryFactory.transient(rssCases[caseName]).build().xml

	// oxlint-disable-next-line typescript/no-unsafe-assignment
	const feed = xmlParser.parse(
		`<feed xmlns:yt="http://www.youtube.com/xml/schemas/2015" xmlns:media="http://search.yahoo.com/mrss/">${rssXml}</feed>`,
	)

	// oxlint-disable-next-line typescript/no-unsafe-member-access, typescript/no-unsafe-return
	return feed?.feed?.entry
}

function loadLockupNode(caseName: keyof typeof lockupCases): ReturnType<typeof Parser.parseItem> {
	return Parser.parseItem(youtubeLockupFactory.transient(lockupCases[caseName]).build())
}

// A fixed clock so relative-date uploadedAt values are reproducible.
const NOW = 1_800_000_000_000

describe('channel server', () => {
	// 2027-01-11T13:20:00Z

	// ---------------------------------------------------------------------------
	// parseRssEntry
	// ---------------------------------------------------------------------------

	describe('parseRssEntry', () => {
		it('short RSS entry -> type short', () => {
			const entry = loadRssEntry('short')
			const result = parseRssEntry(entry, 'UCXuqSBlHAE6Xw-yeJA0Tunw')
			expect(result).not.toBeNull()
			// oxlint-disable-next-line typescript/no-non-null-assertion
			expect(result!.id).toBe('p-EXFD_DHmc')
			// oxlint-disable-next-line typescript/no-non-null-assertion
			expect(result!.type).toBe('short')
			// oxlint-disable-next-line typescript/no-non-null-assertion
			expect(result!.membersOnly).toBe(false)
			// oxlint-disable-next-line typescript/no-non-null-assertion
			expect(result!.durationSeconds).toBeNull()
			// oxlint-disable-next-line typescript/no-non-null-assertion
			expect(result!.scheduledAt).toBeNull()
		})

		it('video RSS entry -> type video', () => {
			const entry = loadRssEntry('video')
			const result = parseRssEntry(entry, 'UCXuqSBlHAE6Xw-yeJA0Tunw')
			expect(result).not.toBeNull()
			// oxlint-disable-next-line typescript/no-non-null-assertion
			expect(result!.id).toBe('DLOQOUWmRpI')
			// oxlint-disable-next-line typescript/no-non-null-assertion
			expect(result!.type).toBe('video')
		})

		it('an entry with no author name -> channelTitle undefined, not an empty string', () => {
			const entry = {
				'yt:videoId': 'aaaaaaaaaaa',
				published: '2026-01-01T00:00:00Z',
				title: 'T',
				link: { '@href': 'https://www.youtube.com/watch?v=aaaaaaaaaaa' },
				author: {},
			}

			const result = parseRssEntry(entry, 'UCtest')
			expect(result?.channelTitle).toBeUndefined()
		})
	})

	// ---------------------------------------------------------------------------
	// mergeStreamsTypes (pure merge function)
	// ---------------------------------------------------------------------------

	describe('mergeStreamsTypes', () => {
		// oxlint-disable-next-line unicorn/consistent-function-scoping
		function makeUpload(id: string, type: Upload['type'], overrides: Partial<Upload> = {}): Upload {
			return {
				id,
				channelId: 'UCtest',
				channelTitle: 'Test Channel',
				title: 'T',
				type,
				typeConfirmed: type === 'short',
				membersOnly: false,
				durationSeconds: null,
				scheduledAt: null,
				views: 0,
				uploadedAt: Date.UTC(2026, 0, 1),
				dateExact: true,
				...overrides,
			}
		}

		it('streams type overrides RSS video with vod, confirmed', () => {
			const rss = [makeUpload('aaa', 'video'), makeUpload('bbb', 'video')]
			const streamMap = new Map([['aaa', makeUpload('aaa', 'vod')]])
			const result = mergeStreamsTypes(rss, streamMap)
			expect(result[0].type).toBe('vod')
			expect(result[0].typeConfirmed).toBe(true)
			// Not in the streams map — never confirmed by RSS alone (see next test).
			expect(result[1].type).toBe('video')
			expect(result[1].typeConfirmed).toBe(false)
		})

		it('RSS short is never overridden by streams type', () => {
			const rss = [makeUpload('shortId', 'short')]
			const streamMap = new Map([['shortId', makeUpload('shortId', 'vod')]])
			const result = mergeStreamsTypes(rss, streamMap)
			expect(result[0].type).toBe('short')
			expect(result[0].typeConfirmed).toBe(true)
		})

		it('an RSS video absent from the (cached, first-page) streams list is unconfirmed, not proven video', () => {
			// Regression: absence from streamMap used to be treated as confirmation the video is a
			// plain 'video'. The streams tab only lists a first page, so a miss proves nothing.
			const rss = [makeUpload('aaa', 'video')]
			const result = mergeStreamsTypes(rss, new Map())
			expect(result[0].type).toBe('video')
			expect(result[0].typeConfirmed).toBe(false)
		})

		it('carries scheduledAt/durationSeconds/membersOnly from the matched stream entry', () => {
			// Regression: the RSS entry's own (null) scheduledAt used to overwrite a known schedule.
			const rss = [makeUpload('aaa', 'video', { scheduledAt: null })]

			const streamEntry = makeUpload('aaa', 'livestream', {
				scheduledAt: Date.UTC(2027, 5, 1, 12, 0),
				durationSeconds: 120,
				membersOnly: true,
			})

			const result = mergeStreamsTypes(rss, new Map([['aaa', streamEntry]]))
			expect(result[0].scheduledAt).toBe(Date.UTC(2027, 5, 1, 12, 0))
			expect(result[0].durationSeconds).toBe(120)
			expect(result[0].membersOnly).toBe(true)
		})
	})

	// ---------------------------------------------------------------------------
	// getChannelStreams-style type inference (parseLockup with fromStreamsTab:true)
	// ---------------------------------------------------------------------------

	describe('parseLockup fromStreamsTab type inference', () => {
		it('completed stream with fromStreamsTab:true -> type vod', () => {
			const node = loadLockupNode('vod')
			const result = parseLockup(node, { now: NOW, fromStreamsTab: true })
			expect(result).not.toBeNull()
			// oxlint-disable-next-line typescript/no-non-null-assertion
			expect(result!.type).toBe('vod')
			// oxlint-disable-next-line typescript/no-non-null-assertion
			expect(result!.durationSeconds).toBe(13_091)
		})

		it('livestream with fromStreamsTab:true -> type livestream (LIVE badge)', () => {
			const node = loadLockupNode('livestream')
			const result = parseLockup(node, { now: NOW, fromStreamsTab: true })
			expect(result).not.toBeNull()
			// oxlint-disable-next-line typescript/no-non-null-assertion
			expect(result!.type).toBe('livestream')
			// oxlint-disable-next-line typescript/no-non-null-assertion
			expect(result!.uploadedAt).toBeNull()
		})

		it('upcoming stream with fromStreamsTab:true -> type livestream + scheduledAt', () => {
			const node = loadLockupNode('upcoming')
			const result = parseLockup(node, { now: NOW, fromStreamsTab: true })
			expect(result).not.toBeNull()
			// oxlint-disable-next-line typescript/no-non-null-assertion
			expect(result!.type).toBe('livestream')
			// oxlint-disable-next-line typescript/no-non-null-assertion
			expect(result!.scheduledAt).toBe(Date.UTC(2027, 1, 20, 0, 0))
			// oxlint-disable-next-line typescript/no-non-null-assertion
			expect(result!.uploadedAt).toBeNull()
		})
	})

	// ---------------------------------------------------------------------------
	// uploadToVideoInfo (Upload -> library.ts VideoInfo mapper)
	// ---------------------------------------------------------------------------

	describe('uploadToVideoInfo', () => {
		// oxlint-disable-next-line unicorn/consistent-function-scoping
		function makeUpload(overrides: Partial<Upload> = {}): Upload {
			return {
				id: 'aaaaaaaaaaa',
				channelId: 'UCtest',
				channelTitle: 'Test Channel',
				title: 'T',
				type: 'video',
				typeConfirmed: true,
				membersOnly: false,
				durationSeconds: 120,
				scheduledAt: null,
				views: 42,
				uploadedAt: Date.UTC(2026, 0, 1),
				dateExact: true,
				...overrides,
			}
		}

		it('maps a confirmed, exact-date upload to a full VideoInfo', () => {
			const info = uploadToVideoInfo(makeUpload())
			expect(info.type).toBe('video')
			expect(info.publishedAt).toEqual(new Date(Date.UTC(2026, 0, 1)))
			expect(info.channelTitle).toBe('Test Channel')
			expect(info.duration).toBe(120)
		})

		it('omits type when unconfirmed', () => {
			const info = uploadToVideoInfo(makeUpload({ typeConfirmed: false }))
			expect(info.type).toBeUndefined()
		})

		it('sets publishedAt with dateExact: false when the date is only approximate ("N days ago")', () => {
			// Regression: this used to omit publishedAt entirely, so a lockup-sourced date was never
			// written and the video fell out of `since`-filtered feeds for good.
			const info = uploadToVideoInfo(makeUpload({ dateExact: false }))
			expect(info.publishedAt).toEqual(new Date(Date.UTC(2026, 0, 1)))
			expect(info.dateExact).toBe(false)
		})

		it('omits publishedAt when uploadedAt is null (ongoing stream / upcoming event)', () => {
			const info = uploadToVideoInfo(makeUpload({ uploadedAt: null }))
			expect(info.publishedAt).toBeUndefined()
		})
	})

	// ---------------------------------------------------------------------------
	// DB-backed tests: upsertChannelRow, getChannelsInfo, sticky short via the mapper
	// ---------------------------------------------------------------------------

	describe('channel.ts DB writes', () => {
		const MIGRATIONS_PATH = path.join(import.meta.dir, '../../db/migrations')
		let sqlite: Database
		let testDb: ReturnType<typeof drizzle>

		beforeAll(() => {
			sqlite = new Database(':memory:')
			sqlite.run('PRAGMA journal_mode = WAL;')
			testDb = drizzle({ client: sqlite })
			migrate(testDb, { migrationsFolder: MIGRATIONS_PATH })
			sqlite.run('PRAGMA foreign_keys = ON;')
		})

		it('a successful channel upsert clears a wrongly-set deleted flag', () => {
			testDb.insert(channelsTable).values({ id: 'UCdeleted', title: 'Old', deleted: true }).run()
			upsertChannelRow({ id: 'UCdeleted', title: 'New Title' }, testDb)

			const row = testDb.select().from(channelsTable).where(eq(channelsTable.id, 'UCdeleted')).get()

			expect(row?.deleted).toBe(false)
			expect(row?.title).toBe('New Title')
		})

		it('upsertChannelRow: an omitted title (e.g. a fetch that found no usable title) keeps the known one', () => {
			testDb.insert(channelsTable).values({ id: 'UCknowntitle', title: 'Known Title' }).run()
			upsertChannelRow({ id: 'UCknowntitle', refreshedAt: new Date() }, testDb)

			const row = testDb
				.select()
				.from(channelsTable)
				.where(eq(channelsTable.id, 'UCknowntitle'))
				.get()

			expect(row?.title).toBe('Known Title')
		})

		it('a livestream seeded by the player is not downgraded when RSS lists it and the streams-tab cross-check misses (first page only, not proof)', () => {
			upsertVideo(
				{
					id: 'livevideo01',
					title: 'Live',
					channelId: 'UClivestrm',
					channelTitle: 'Live Channel',
					type: 'livestream',
				},
				testDb,
			)

			const rss: Upload[] = [
				{
					id: 'livevideo01',
					channelId: 'UClivestrm',
					channelTitle: 'Live Channel',
					title: 'Live',
					type: 'video',
					typeConfirmed: false,
					membersOnly: false,
					durationSeconds: null,
					scheduledAt: null,
					views: 0,
					uploadedAt: Date.UTC(2026, 0, 1),
					dateExact: true,
				},
			]

			// `streams = []` (the tab's cached first page doesn't include it this call).
			const merged = mergeStreamsTypes(rss, new Map())
			upsertVideo(uploadToVideoInfo(merged[0]), testDb)

			const row = testDb.select().from(videosTable).where(eq(videosTable.id, 'livevideo01')).get()

			expect(row?.type).toBe('livestream')
		})

		it('an upcoming stream listed in both RSS and the streams tab keeps its scheduledAt (RSS null does not overwrite it)', () => {
			const scheduledAt = Date.UTC(2027, 5, 1, 12, 0)

			const streamEntry: Upload = {
				id: 'upcoming01',
				channelId: 'UCupcoming',
				channelTitle: 'Upcoming Channel',
				title: 'Upcoming',
				type: 'livestream',
				typeConfirmed: true,
				membersOnly: false,
				durationSeconds: null,
				scheduledAt,
				views: 0,
				uploadedAt: null,
				dateExact: false,
			}

			const rss: Upload[] = [
				{
					...streamEntry,
					type: 'video',
					typeConfirmed: false,
					// oxlint-disable-next-line eslint/no-inline-comments
					scheduledAt: null, // RSS never carries a schedule
					uploadedAt: Date.UTC(2026, 0, 1),
					dateExact: true,
				},
			]

			const merged = mergeStreamsTypes(rss, new Map([['upcoming01', streamEntry]]))
			upsertVideo(uploadToVideoInfo(merged[0]), testDb)

			const row = testDb.select().from(videosTable).where(eq(videosTable.id, 'upcoming01')).get()

			expect(row?.scheduledAt).not.toBeNull()
			expect(row?.scheduledAt?.getTime()).toBe(scheduledAt)
		})

		it('a sticky short type survives a re-upsert from an unconfirmed RSS video mapping', () => {
			const shortUpload: Upload = {
				id: 'shortvideo1',
				channelId: 'UCsticky',
				channelTitle: 'Sticky Channel',
				title: 'A short',
				type: 'short',
				typeConfirmed: true,
				membersOnly: false,
				durationSeconds: null,
				scheduledAt: null,
				views: 5,
				uploadedAt: Date.UTC(2026, 0, 1),
				dateExact: true,
			}

			upsertVideo(uploadToVideoInfo(shortUpload), testDb)

			// A later RSS re-upsert whose streams cross-check failed this call: type unconfirmed.
			const reUpload: Upload = { ...shortUpload, type: 'video', typeConfirmed: false }
			upsertVideo(uploadToVideoInfo(reUpload), testDb)

			const row = testDb.select().from(videosTable).where(eq(videosTable.id, 'shortvideo1')).get()

			expect(row?.type).toBe('short')
		})

		it('a confirmed video type still cannot downgrade a sticky short (library.ts sticky rule)', () => {
			const shortUpload: Upload = {
				id: 'shortvideo2',
				channelId: 'UCsticky2',
				channelTitle: 'Sticky Channel 2',
				title: 'A short',
				type: 'short',
				typeConfirmed: true,
				membersOnly: false,
				durationSeconds: null,
				scheduledAt: null,
				views: 5,
				uploadedAt: Date.UTC(2026, 0, 1),
				dateExact: true,
			}

			upsertVideo(uploadToVideoInfo(shortUpload), testDb)

			const confirmedVideo: Upload = { ...shortUpload, type: 'video', typeConfirmed: true }
			upsertVideo(uploadToVideoInfo(confirmedVideo), testDb)

			const row = testDb.select().from(videosTable).where(eq(videosTable.id, 'shortvideo2')).get()

			expect(row?.type).toBe('short')
		})

		it('getChannelsInfo fetches only missing/stale channels and leaves fresh ones alone', async () => {
			const now = Date.now()
			testDb
				.insert(channelsTable)
				.values([
					{
						id: 'UCfresh',
						title: 'Fresh Channel',
						avatarUrl: 'https://example.com/a.jpg',
						refreshedAt: new Date(now - 60_000),
					},
					{
						id: 'UCstale',
						title: 'Stale Channel',
						avatarUrl: 'https://example.com/b.jpg',
						refreshedAt: new Date(now - 25 * 60 * 60_000),
					},
					{
						// Uploads synced (getChannelUploads/getChannelStreams), but getChannelInfo never
						// ran for it — no avatar yet. Not stale: refreshedAt is recent (regression: this
						// used to be forced stale by a bare `!avatarUrl` check, every render, forever).
						id: 'UCnoavatar',
						title: 'No Avatar Yet',
						avatarUrl: null,
						refreshedAt: new Date(now - 60_000),
					},
					{
						// A genuine stub: never refreshed at all (e.g. created by a video upsert before
						// its channel was ever synced). Always stale.
						id: 'UCneverrefreshed',
						title: 'UCneverrefreshed',
						avatarUrl: null,
						refreshedAt: null,
					},
				])
				.run()

			const calls: string[] = []

			// oxlint-disable-next-line eslint/func-style, typescript/promise-function-async
			const fetchInfo = (id: string): Promise<ChannelInfo> => {
				calls.push(id)

				return Promise.resolve({
					id,
					handle: null,
					displayName: `Fetched ${id}`,
					avatarUrl: 'https://x/y.jpg',
				})
			}

			const result = await getChannelsInfo(
				['UCfresh', 'UCstale', 'UCnoavatar', 'UCneverrefreshed', 'UCmissing'],
				{ db: testDb, fetchInfo },
			)

			expect(calls.toSorted()).toEqual(['UCmissing', 'UCneverrefreshed', 'UCstale'])
			expect(result.get('UCfresh')?.displayName).toBe('Fresh Channel')
			expect(result.get('UCstale')?.displayName).toBe('Fetched UCstale')
			expect(result.get('UCnoavatar')?.displayName).toBe('No Avatar Yet')
			expect(result.get('UCneverrefreshed')?.displayName).toBe('Fetched UCneverrefreshed')
			expect(result.get('UCmissing')?.displayName).toBe('Fetched UCmissing')
		})

		it('getChannelsInfo skips a deleted row and falls back to the existing row on a failed fetch', async () => {
			const now = Date.now()
			testDb
				.insert(channelsTable)
				.values([
					{
						id: 'UCgone',
						title: 'Gone Channel',
						avatarUrl: 'https://example.com/gone.jpg',
						// oxlint-disable-next-line eslint/no-inline-comments
						refreshedAt: new Date(now - 25 * 60 * 60_000), // Stale by age too
						deleted: true,
					},
					{
						id: 'UCflaky',
						title: 'Flaky Channel',
						avatarUrl: 'https://example.com/flaky.jpg',
						// oxlint-disable-next-line eslint/no-inline-comments
						refreshedAt: new Date(now - 25 * 60 * 60_000), // Stale: triggers a fetch attempt
					},
				])
				.run()

			const calls: string[] = []

			// oxlint-disable-next-line eslint/func-style, typescript/promise-function-async
			const fetchInfo = (id: string): Promise<ChannelInfo> => {
				calls.push(id)

				return Promise.reject(new Error(`${id} unavailable`))
			}

			const result = await getChannelsInfo(['UCgone', 'UCflaky'], { db: testDb, fetchInfo })

			// The deleted row is never even attempted; the flaky one is tried at most once.
			expect(calls).toEqual(['UCflaky'])
			expect(result.get('UCgone')?.displayName).toBe('Gone Channel')
			expect(result.get('UCflaky')?.displayName).toBe('Flaky Channel')
		})
	})

	// ---------------------------------------------------------------------------
	// refreshChannel (DATA-2)
	// ---------------------------------------------------------------------------

	describe('refreshChannel', () => {
		const MIGRATIONS_PATH = path.join(import.meta.dir, '../../db/migrations')
		let sqlite: Database
		let testDb: ReturnType<typeof drizzle>
		const originalFetch = globalThis.fetch

		beforeAll(() => {
			sqlite = new Database(':memory:')
			sqlite.run('PRAGMA journal_mode = WAL;')
			testDb = drizzle({ client: sqlite })
			migrate(testDb, { migrationsFolder: MIGRATIONS_PATH })
			sqlite.run('PRAGMA foreign_keys = ON;')
		})

		beforeEach(() => {
			resetCircuits()
		})
		afterEach(() => {
			vi.useRealTimers()
			globalThis.fetch = originalFetch
			resetCircuits()
		})

		// oxlint-disable-next-line unicorn/consistent-function-scoping
		function mockRss(handler: () => Response): void {
			// oxlint-disable-next-line typescript/no-unsafe-type-assertion, anti-slop/no-chained-type-assertions, anti-slop/require-safety-comment-for-type-assertion, typescript/promise-function-async
			globalThis.fetch = (() => Promise.resolve(handler())) as unknown as typeof fetch
		}

		// Minimal fake `youtube().getChannel(id)` result — only the fields refreshChannel's call path
		// (via getChannelVideos/getChannelStreams) touches.
		// oxlint-disable-next-line unicorn/consistent-function-scoping
		function fakeChannelPage(opts: { hasVideos?: boolean; hasLiveStreams?: boolean } = {}) {
			// oxlint-disable-next-line typescript/no-unsafe-return, anti-slop/require-safety-comment-for-type-assertion, typescript/no-unsafe-type-assertion
			return {
				metadata: { title: 'Fake Channel', avatar: [] },
				has_videos: opts.hasVideos ?? false,
				has_live_streams: opts.hasLiveStreams ?? false,
				getVideos: mock<TabLoader>().mockResolvedValue({ videos: [] }),
				getLiveStreams: mock<TabLoader>().mockResolvedValue({ videos: [] }),
				// oxlint-disable-next-line typescript/no-explicit-any
			} as any
		}

		it('reads the videos tab but not the streams tab when streams=false and RSS succeeds', async () => {
			mockRss(() => new Response('<feed></feed>', { status: 200 }))
			// oxlint-disable-next-line typescript/no-unsafe-assignment -- fakeChannelPage is typed any.
			const page = fakeChannelPage({ hasVideos: true, hasLiveStreams: true })
			const getVideos = spyOn(page, 'getVideos')
			const getLiveStreams = spyOn(page, 'getLiveStreams')

			// oxlint-disable-next-line typescript/no-unsafe-argument, typescript/no-unsafe-type-assertion, anti-slop/require-safety-comment-for-type-assertion
			const spy = spyOn(youtubeModule, 'youtube').mockResolvedValue({
				// oxlint-disable-next-line typescript/no-unsafe-argument -- fakeChannelPage is typed any.
				getChannel: mock<ChannelLoader>().mockResolvedValue(page),
				// oxlint-disable-next-line typescript/no-explicit-any
			} as any)

			await refreshChannel('UCreadstabsxxxxxxxxxxxxx', { streams: false, db: testDb })

			expect(getVideos).toHaveBeenCalledTimes(1)
			expect(getLiveStreams).not.toHaveBeenCalled()
			spy.mockRestore()
		})

		// ---------------------------------------------------------------------------
		// parseAbout
		// ---------------------------------------------------------------------------

		describe('parseAbout', () => {
			/** Builds a duck-typed YTNode-like object for testing parseAbout without real InnerTube JSON. */
			// oxlint-disable-next-line unicorn/consistent-function-scoping, anti-slop/no-unsafe-dictionary-type
			function makeNode(typeName: string, fields: Record<string, unknown>) {
				return {
					type: typeName,
					is(...types: { type: string }[]) {
						return types.some((t) => t.type === typeName)
					},
					...fields,
				}
			}

			// oxlint-disable-next-line unicorn/consistent-function-scoping
			function makeText(value: string) {
				return { toString: () => value }
			}

			it('returns null for null input', () => {
				expect(parseAbout(null)).toBeNull()
				// oxlint-disable-next-line unicorn/no-useless-undefined
				expect(parseAbout(undefined)).toBeNull()
			})

			it('returns null for an unknown node type', () => {
				const node = makeNode('SomethingElse', {})
				expect(parseAbout(node)).toBeNull()
			})

			it('parses an AboutChannelView (modern format) with redirect links', () => {
				const node = makeNode('AboutChannel', {
					metadata: {
						description: 'A game developer channel.',
						canonical_channel_url: 'https://www.youtube.com/@Samifyingplus',
						country: 'AT',
						view_count: '1,185,458 views',
						joined_date: makeText('Dec 16, 2021'),
						links: [
							{
								title: makeText('Twitch'),
								link: makeText(
									'https://www.youtube.com/redirect?q=https%3A%2F%2Ftwitch.tv%2Fsamifyingplus',
								),
							},
							{
								title: makeText('Direct'),
								link: makeText('https://example.com/direct'),
							},
						],
					},
				})

				const result = parseAbout(node)
				expect(result).not.toBeNull()
				// oxlint-disable-next-line typescript/no-non-null-assertion
				expect(result!.description).toBe('A game developer channel.')
				// oxlint-disable-next-line typescript/no-non-null-assertion
				expect(result!.canonicalUrl).toBe('https://www.youtube.com/@Samifyingplus')
				// oxlint-disable-next-line typescript/no-non-null-assertion
				expect(result!.country).toBe('AT')
				// oxlint-disable-next-line typescript/no-non-null-assertion
				expect(result!.views).toBe('1,185,458 views')
				// oxlint-disable-next-line typescript/no-non-null-assertion
				expect(result!.joined).toBe('Dec 16, 2021')
				// oxlint-disable-next-line typescript/no-non-null-assertion
				expect(result!.links).toHaveLength(2)
				// oxlint-disable-next-line typescript/no-non-null-assertion
				expect(result!.links[0]).toEqual({
					title: 'Twitch',
					url: 'https://twitch.tv/samifyingplus',
				})
				// oxlint-disable-next-line typescript/no-non-null-assertion
				expect(result!.links[1]).toEqual({ title: 'Direct', url: 'https://example.com/direct' })
			})

			it('filters links with non-http(s) URLs', () => {
				const node = makeNode('AboutChannel', {
					metadata: {
						description: '',
						canonical_channel_url: null,
						country: null,
						view_count: null,
						joined_date: null,
						links: [
							{
								title: makeText('Bad'),
								// oxlint-disable-next-line eslint/no-script-url -- security test input
								link: makeText('javascript:alert(1)'),
							},
							{
								title: makeText('Good'),
								link: makeText('https://example.com'),
							},
						],
					},
				})

				const result = parseAbout(node)
				// oxlint-disable-next-line typescript/no-non-null-assertion
				expect(result!.links).toHaveLength(1)
				// oxlint-disable-next-line typescript/no-non-null-assertion
				expect(result!.links[0].url).toBe('https://example.com')
			})

			it('returns null when AboutChannel has no metadata', () => {
				const node = makeNode('AboutChannel', { metadata: null })
				expect(parseAbout(node)).toBeNull()
			})

			it('parses a ChannelAboutFullMetadata (legacy format)', () => {
				const node = makeNode('ChannelAboutFullMetadata', {
					description: makeText('Legacy channel.'),
					canonical_channel_url: 'https://www.youtube.com/@LegacyChannel',
					country: makeText('US'),
					view_count: makeText('500,000 views'),
					joined_date: makeText('Jan 1, 2010'),
					primary_links: [
						{
							title: makeText('Twitter'),
							endpoint: {
								metadata: {
									url: 'https://www.youtube.com/redirect?q=https%3A%2F%2Ftwitter.com%2Flegacy',
								},
							},
						},
					],
				})

				const result = parseAbout(node)
				expect(result).not.toBeNull()
				// oxlint-disable-next-line typescript/no-non-null-assertion
				expect(result!.description).toBe('Legacy channel.')
				// oxlint-disable-next-line typescript/no-non-null-assertion
				expect(result!.country).toBe('US')
				// oxlint-disable-next-line typescript/no-non-null-assertion
				expect(result!.joined).toBe('Jan 1, 2010')
				// oxlint-disable-next-line typescript/no-non-null-assertion
				expect(result!.links[0]).toEqual({ title: 'Twitter', url: 'https://twitter.com/legacy' })
			})
		})
		it('a single RSS failure does not trip the global breaker; a 3rd consecutive one does', async () => {
			vi.useFakeTimers()
			let fetchCalls = 0
			mockRss(() => {
				fetchCalls += 1

				return new Response('', { status: 503 })
			})

			// RSS failing falls back to the videos tab, which loads the page — stub it out.
			// oxlint-disable-next-line typescript/no-unsafe-argument, anti-slop/require-safety-comment-for-type-assertion, typescript/no-unsafe-type-assertion
			const spy = spyOn(youtubeModule, 'youtube').mockResolvedValue({
				// oxlint-disable-next-line typescript/no-unsafe-argument -- fakeChannelPage is typed any.
				getChannel: mock<ChannelLoader>().mockResolvedValue(fakeChannelPage()),
				// oxlint-disable-next-line typescript/no-explicit-any
			} as any)

			await refreshThroughRetry('UCbreaker1xxxxxxxxxxxxxx', { streams: false, db: testDb })
			expect(fetchCalls).toBe(2)
			await refreshThroughRetry('UCbreaker1xxxxxxxxxxxxxx', { streams: false, db: testDb })
			// Still attempting RSS after just 1 failure — the breaker needs 3 consecutive.
			expect(fetchCalls).toBe(4)
			await refreshThroughRetry('UCbreaker1xxxxxxxxxxxxxx', { streams: false, db: testDb })
			expect(fetchCalls).toBe(6)
			// The 3rd consecutive failure trips the breaker: the 4th call short-circuits before fetch.
			await refreshThroughRetry('UCbreaker1xxxxxxxxxxxxxx', { streams: false, db: testDb })
			expect(fetchCalls).toBe(6)

			spy.mockRestore()
		})
	})

	// ---------------------------------------------------------------------------
	// RSS circuit-breaker half-open (a reachable probe closes the circuit)
	// ---------------------------------------------------------------------------

	describe('refreshChannel RSS breaker half-open', () => {
		const MIGRATIONS_PATH = path.join(import.meta.dir, '../../db/migrations')
		let sqlite2: Database
		let halfOpenDb: ReturnType<typeof drizzle>
		const originalFetch = globalThis.fetch

		beforeAll(() => {
			sqlite2 = new Database(':memory:')
			sqlite2.run('PRAGMA journal_mode = WAL;')
			halfOpenDb = drizzle({ client: sqlite2 })
			migrate(halfOpenDb, { migrationsFolder: MIGRATIONS_PATH })
			sqlite2.run('PRAGMA foreign_keys = ON;')
		})

		beforeEach(() => {
			resetCircuits()
		})
		afterEach(() => {
			vi.useRealTimers()
			globalThis.fetch = originalFetch
			resetCircuits()
		})

		it('a 404 probe after the cool-down closes the circuit without retrying', async () => {
			vi.useFakeTimers()
			// Trip the breaker with three logical failures, each attempted twice.
			let fetchCalls = 0
			let status = 503
			// oxlint-disable-next-line anti-slop/no-chained-type-assertions, anti-slop/require-safety-comment-for-type-assertion, typescript/no-unsafe-type-assertion, typescript/promise-function-async
			globalThis.fetch = (() => {
				fetchCalls += 1

				return Promise.resolve(new Response('', { status }))
			}) as unknown as typeof fetch

			// oxlint-disable-next-line typescript/no-unsafe-argument, anti-slop/require-safety-comment-for-type-assertion, typescript/no-unsafe-type-assertion
			const pageSpy = spyOn(youtubeModule, 'youtube').mockResolvedValue({
				getChannel: () =>
					// oxlint-disable-next-line anti-slop/require-safety-comment-for-type-assertion, typescript/no-unsafe-return, typescript/no-unsafe-type-assertion
					Promise.resolve({
						metadata: { title: 'Test', avatar: [] },
						has_videos: false,
						has_live_streams: false,
						getVideos: mock<TabLoader>().mockResolvedValue({ videos: [] }),
						getLiveStreams: mock<TabLoader>().mockResolvedValue({ videos: [] }),
						// oxlint-disable-next-line typescript/no-explicit-any
					}) as any,
				// oxlint-disable-next-line typescript/no-explicit-any
			} as any)

			for (let i = 0; i < 3; i += 1) {
				// oxlint-disable-next-line eslint/no-await-in-loop
				await refreshThroughRetry(`UCbrkrhalfopen${i.toString().padStart(10, '0')}`, {
					streams: false,
					db: halfOpenDb,
				})
			}

			expect(fetchCalls).toBe(6)
			expect(circuitStates().rss).toBe('open')
			await refreshChannel('UCbrkrhalfopenblocked000', { streams: false, db: halfOpenDb })
			expect(fetchCalls).toBe(6)

			const clockSpy = spyOn(Date, 'now').mockReturnValue(Date.now() + 10 * 60_000 + 1)
			status = 404
			expect(circuitStates().rss).toBe('half-open')

			try {
				await refreshChannel('UCbrkrhalfopenreset00000', { streams: false, db: halfOpenDb })
				expect(fetchCalls).toBe(7)
				expect(circuitStates().rss).toBe('closed')
				await refreshChannel('UCbrkrhalfopenreset00001', { streams: false, db: halfOpenDb })
				expect(fetchCalls).toBe(8)
				expect(circuitStates().rss).toBe('closed')
			} finally {
				clockSpy.mockRestore()
			}

			pageSpy.mockRestore()
		})
	})

	// ---------------------------------------------------------------------------
	// getChannelStreams: unknown metadata does not overwrite known title/handle
	// ---------------------------------------------------------------------------

	describe('getChannelStreams unknown metadata', () => {
		const MIGRATIONS_PATH = path.join(import.meta.dir, '../../db/migrations')
		let sqlite3: Database
		let metaDb: ReturnType<typeof drizzle>

		beforeAll(() => {
			sqlite3 = new Database(':memory:')
			sqlite3.run('PRAGMA journal_mode = WAL;')
			metaDb = drizzle({ client: sqlite3 })
			migrate(metaDb, { migrationsFolder: MIGRATIONS_PATH })
			sqlite3.run('PRAGMA foreign_keys = ON;')
		})

		it('a page with no title does not write the id as title or clear the known title', async () => {
			const channelId = 'UCnotitletest00000000000'
			// Seed a channel with a known title.
			metaDb
				.insert(channelsTable)
				.values({ id: channelId, title: 'Known Title', hasStreams: true })
				.run()

			// oxlint-disable-next-line typescript/no-unsafe-argument, anti-slop/require-safety-comment-for-type-assertion, typescript/no-unsafe-type-assertion
			const spy = spyOn(youtubeModule, 'youtube').mockResolvedValue({
				getChannel: () =>
					// oxlint-disable-next-line anti-slop/require-safety-comment-for-type-assertion, typescript/no-unsafe-return, typescript/no-unsafe-type-assertion
					Promise.resolve({
						// No title in metadata — page.metadata.title is undefined/null.
						metadata: { avatar: [] },
						has_live_streams: true,
						getLiveStreams: mock<TabLoader>().mockResolvedValue({ videos: [] }),
						// oxlint-disable-next-line typescript/no-explicit-any
					}) as any,
				// oxlint-disable-next-line typescript/no-explicit-any
			} as any)

			await getChannelStreams(channelId, metaDb)

			const row = metaDb.select().from(channelsTable).where(eq(channelsTable.id, channelId)).get()

			expect(row?.title).toBe('Known Title')
			spy.mockRestore()
		})
	})

	// ---------------------------------------------------------------------------
	// refreshChannel: RSS ok + streams-tab ChannelError → uploaded videos, not deleted
	// ---------------------------------------------------------------------------

	describe('refreshChannel false-deletion guard', () => {
		const MIGRATIONS_PATH = path.join(import.meta.dir, '../../db/migrations')
		let sqlite4: Database
		let falseDelDb: ReturnType<typeof drizzle>
		const originalFetch = globalThis.fetch

		beforeAll(() => {
			sqlite4 = new Database(':memory:')
			sqlite4.run('PRAGMA journal_mode = WAL;')
			falseDelDb = drizzle({ client: sqlite4 })
			migrate(falseDelDb, { migrationsFolder: MIGRATIONS_PATH })
			sqlite4.run('PRAGMA foreign_keys = ON;')
		})

		afterEach(() => {
			globalThis.fetch = originalFetch
			resetCircuits()
		})

		it('RSS succeeds + streams-tab throws ChannelError → videos upserted, no ChannelError rethrown', async () => {
			const channelId = 'UCfalsedelete00000000000'
			falseDelDb
				.insert(channelsTable)
				.values({ id: channelId, title: 'Test', hasStreams: true })
				.run()

			// RSS returns a minimal valid feed with one entry so uploads are upserted.
			// oxlint-disable-next-line anti-slop/no-chained-type-assertions, anti-slop/require-safety-comment-for-type-assertion, typescript/no-unsafe-type-assertion, typescript/promise-function-async
			globalThis.fetch = (() =>
				Promise.resolve(
					new Response(
						`<feed xmlns:yt="http://www.youtube.com/xml/schemas/2015" xmlns:media="http://search.yahoo.com/mrss/">
					<entry>
						<id>yt:video:dQw4w9WgXcQ</id>
						<yt:videoId>dQw4w9WgXcQ</yt:videoId>
						<yt:channelId>${channelId}</yt:channelId>
						<title>Test Video</title>
						<author><name>Test</name><uri>https://www.youtube.com/channel/${channelId}</uri></author>
						<published>2027-01-01T00:00:00Z</published>
						<updated>2027-01-01T00:00:00Z</updated>
					</entry>
				</feed>`,
						{ status: 200 },
					),
				)) as unknown as typeof fetch

			// Streams tab always throws ChannelError.
			// oxlint-disable-next-line typescript/no-unsafe-argument, anti-slop/require-safety-comment-for-type-assertion, typescript/no-unsafe-type-assertion
			const spy = spyOn(youtubeModule, 'youtube').mockResolvedValue({
				getChannel: mock<ChannelLoader>().mockRejectedValue(
					new Utils.ChannelError('This channel does not exist.'),
				),
				// oxlint-disable-next-line typescript/no-explicit-any
			} as any)

			// Should NOT throw — RSS succeeded, so the ChannelError is suppressed.
			const uploads = await refreshChannel(channelId, { streams: true, db: falseDelDb })
			expect(uploads.length).toBeGreaterThan(0)

			// The video was upserted.
			const rows = falseDelDb
				.select()
				.from(videosTable)
				.where(eq(videosTable.channelId, channelId))
				.all()

			expect(rows.length).toBeGreaterThan(0)

			spy.mockRestore()
		})
	})

	// ---------------------------------------------------------------------------
	// MergeVideosTab and the videos-tab fetch in refreshChannel
	// ---------------------------------------------------------------------------

	describe('mergeVideosTab', () => {
		// oxlint-disable-next-line unicorn/consistent-function-scoping
		function makeUpload(id: string, overrides: Partial<Upload> = {}): Upload {
			return {
				id,
				channelId: 'UCtest',
				title: 'T',
				type: 'video',
				typeConfirmed: false,
				membersOnly: false,
				durationSeconds: null,
				scheduledAt: null,
				views: 0,
				uploadedAt: Date.UTC(2026, 0, 1),
				dateExact: true,
				...overrides,
			}
		}

		it('adds a tab-only video with its estimated date and keeps RSS dates for shared videos', () => {
			const rss = [makeUpload('shared', { uploadedAt: 1000 })]

			const tab = [
				makeUpload('shared', { uploadedAt: 5000, dateExact: false, durationSeconds: 61 }),
				makeUpload('tabOnly', { uploadedAt: 9000, dateExact: false, typeConfirmed: true }),
			]

			expect(mergeVideosTab(rss, tab)).toMatchObject([
				{ id: 'shared', uploadedAt: 1000, dateExact: true, durationSeconds: 61 },
				{ id: 'tabOnly', uploadedAt: 9000, dateExact: false },
			])
		})

		it('adopts a tab livestream/vod type for an unconfirmed RSS video, but not a plain video', () => {
			const rss = [makeUpload('live'), makeUpload('plain')]

			const tab = [
				makeUpload('live', { type: 'livestream', scheduledAt: 7, typeConfirmed: true }),
				makeUpload('plain', { type: 'video', typeConfirmed: true }),
			]

			expect(mergeVideosTab(rss, tab)).toMatchObject([
				{ id: 'live', type: 'livestream', typeConfirmed: true, scheduledAt: 7 },
				{ id: 'plain', type: 'video', typeConfirmed: false },
			])
		})

		it('keeps a type the streams tab confirmed and an RSS short', () => {
			const rss = [
				makeUpload('vod', { type: 'vod', typeConfirmed: true }),
				makeUpload('short', { type: 'short', typeConfirmed: true }),
			]

			const tab = [
				makeUpload('vod', { type: 'livestream', typeConfirmed: true }),
				makeUpload('short', { type: 'livestream', typeConfirmed: true }),
			]

			expect(mergeVideosTab(rss, tab)).toMatchObject([
				{ id: 'vod', type: 'vod' },
				{ id: 'short', type: 'short' },
			])
		})
	})

	describe('refreshChannel videos tab', () => {
		const MIGRATIONS_PATH = path.join(import.meta.dir, '../../db/migrations')
		let tabSqlite: Database
		let tabDb: ReturnType<typeof drizzle>
		const originalFetch = globalThis.fetch
		const exactDate = '2026-01-01T00:00:00Z'

		beforeAll(() => {
			tabSqlite = new Database(':memory:')
			tabSqlite.run('PRAGMA journal_mode = WAL;')
			tabDb = drizzle({ client: tabSqlite })
			migrate(tabDb, { migrationsFolder: MIGRATIONS_PATH })
			tabSqlite.run('PRAGMA foreign_keys = ON;')
		})

		beforeEach(() => {
			resetCircuits()
		})
		afterEach(() => {
			globalThis.fetch = originalFetch
			resetCircuits()
		})

		function mockRssEntries(videoIds: string[], published = exactDate): void {
			const entries = videoIds
				.map((videoId) => youtubeRssEntryFactory.transient({ videoId, published }).build().xml)
				.join('')

			// oxlint-disable-next-line typescript/no-unsafe-type-assertion, anti-slop/no-chained-type-assertions, anti-slop/require-safety-comment-for-type-assertion, typescript/promise-function-async
			globalThis.fetch = (() =>
				Promise.resolve(
					new Response(
						`<feed xmlns:yt="http://www.youtube.com/xml/schemas/2015" xmlns:media="http://search.yahoo.com/mrss/">${entries}</feed>`,
						{ status: 200 },
					),
				)) as unknown as typeof fetch
		}

		// oxlint-disable-next-line unicorn/consistent-function-scoping
		function mockRssDown(): void {
			// oxlint-disable-next-line typescript/no-unsafe-type-assertion, anti-slop/no-chained-type-assertions, anti-slop/require-safety-comment-for-type-assertion, typescript/promise-function-async
			globalThis.fetch = (() =>
				Promise.resolve(new Response('', { status: 404 }))) as unknown as typeof fetch
		}

		// oxlint-disable-next-line unicorn/consistent-function-scoping
		function mockTab(getVideos: TabLoader, getBasicInfo?: PlayerLoader) {
			// oxlint-disable-next-line typescript/no-unsafe-argument, typescript/no-unsafe-type-assertion, anti-slop/require-safety-comment-for-type-assertion
			return spyOn(youtubeModule, 'youtube').mockResolvedValue({
				getChannel: mock<ChannelLoader>().mockResolvedValue({
					metadata: { title: 'Fake Channel', avatar: [] },
					has_videos: true,
					has_live_streams: false,
					getVideos,
				}),
				getBasicInfo,
				// oxlint-disable-next-line typescript/no-explicit-any
			} as any)
		}

		// oxlint-disable-next-line unicorn/consistent-function-scoping
		function tabNode(id: string): ReturnType<typeof Parser.parseItem> {
			return Parser.parseItem(
				youtubeLockupFactory
					.transient({
						id,
						durationText: '4:05',
						metadataParts: ['3 minutes ago'],
					})
					.build(),
			)
		}

		function publishedAt(videoId: string): Date | null | undefined {
			return tabDb.select().from(videosTable).where(eq(videosTable.id, videoId)).get()?.publishedAt
		}

		function availability(id: string) {
			return tabDb
				.select({ unlisted: videosTable.unlisted, unavailable: videosTable.unavailable })
				.from(videosTable)
				.where(eq(videosTable.id, id))
				.get()
		}

		it('inserts a video only on the tab with an estimated date, and RSS later overwrites it with the exact one', async () => {
			const channelId = 'UCtabonlyvideo00000000a0'
			const videoId = 'tabOnlyVid1'
			mockRssEntries([])
			const node = tabNode(videoId)

			const spy = mockTab(mock<TabLoader>().mockResolvedValue({ videos: [node] }))

			await refreshChannel(channelId, { streams: false, db: tabDb })
			const estimate = publishedAt(videoId)

			expect(Math.abs((estimate?.getTime() ?? 0) - (Date.now() - 3 * 60_000))).toBeLessThan(60_000)
			expect(
				tabDb.select().from(videosTable).where(eq(videosTable.id, videoId)).get(),
			).toMatchObject({
				duration: 245,
			})

			mockRssEntries([videoId])
			await refreshChannel(channelId, { streams: false, db: tabDb })

			expect(publishedAt(videoId)).toEqual(new Date(exactDate))
			spy.mockRestore()
		})

		it('never overwrites an exact RSS date with the tab estimate', async () => {
			const channelId = 'UCexactkeptvideo00000b00'
			const videoId = 'exactKept11'
			mockRssEntries([videoId])
			const node = tabNode(videoId)

			const spy = mockTab(mock<TabLoader>().mockResolvedValue({ videos: [node] }))

			await refreshChannel(channelId, { streams: false, db: tabDb })
			// RSS no longer lists it (rolled out of the feed); only the estimate arrives.
			mockRssEntries([])
			await refreshChannel(channelId, { streams: false, db: tabDb })

			expect(publishedAt(videoId)).toEqual(new Date(exactDate))
			spy.mockRestore()
		})

		it('succeeds from RSS alone when the tab fails, and from the tab alone when RSS fails', async () => {
			const videoId = 'oneSource11'
			const node = tabNode(videoId)

			mockRssEntries([videoId])

			const failingTab = mockTab(mock<TabLoader>().mockRejectedValue(new Error('tab down')))

			const rssOnly = await refreshChannel('UConlyrsssource0000000c0', {
				streams: false,
				db: tabDb,
			})

			failingTab.mockRestore()

			mockRssDown()

			const tabOnly = mockTab(mock<TabLoader>().mockResolvedValue({ videos: [node] }))

			const fromTab = await refreshChannel('UConlytabsource0000000d0', {
				streams: false,
				db: tabDb,
			})

			tabOnly.mockRestore()

			expect(rssOnly.map(({ id }) => id)).toEqual([videoId])
			expect(fromTab.map(({ id }) => id)).toEqual([videoId])
		})

		describe('with an RSS upload that neither tab lists', () => {
			const channelId = 'UCnextbroadcast000000g00'
			const nextStreamId = 'nextStream1'
			const videoId = 'listedVideo'

			const player = mock<(id: string) => Promise<VideoInfo>>().mockResolvedValue(
				videoInfoFactory.build({
					id: nextStreamId,
					channelId,
					type: 'livestream',
					duration: 0,
					publishedAt: Date.parse(exactDate),
				}),
			)

			beforeAll(async () => {
				mockRssEntries([nextStreamId, videoId])
				const spy = mockTab(mock<TabLoader>().mockResolvedValue({ videos: [tabNode(videoId)] }))

				await refreshChannel(channelId, {
					streams: false,
					db: tabDb,
					fetchFromYoutube: player,
				})
				spy.mockRestore()
			})

			it('stores the type the player reports instead of a plain video', () => {
				expect(
					tabDb
						.select({ type: videosTable.type })
						.from(videosTable)
						.where(eq(videosTable.id, nextStreamId))
						.get(),
				).toEqual({ type: 'livestream' })
			})

			it('asks the player only about the unlisted upload', () => {
				expect(player.mock.calls.map(([id]) => id)).toEqual([nextStreamId])
			})
		})

		describe('with stored uploads the channel no longer lists', () => {
			const channelId = 'UCreuploadedvideo0000h00'
			const reuploadId = 'reupload001'
			const unlistedId = 'firstCopy01'
			const deletedId = 'deletedVid1'
			const publicId = 'stillPublic'
			const beforeRssId = 'beforeRss01'
			const onlyVideoId = 'onlyVideo01'
			const gone = new Set([deletedId])
			/* Read on every refresh: the channel page, and the loader on it, is cached between them. */
			const tabIds: string[] = []
			/* A full feed, so its oldest entry limits which stored uploads it should still hold. */
			const fullFeed = [reuploadId, ...Array.from({ length: 14 }, (_, i) => `rssFiller${i + 10}`)]

			const player = mock<(id: string) => Promise<VideoInfo>>(async (id) =>
				gone.has(id)
					? Promise.reject(new UnavailableVideoError(id))
					: Promise.resolve(
							videoInfoFactory.build({
								id,
								channelId,
								unlisted: id === unlistedId || id === onlyVideoId,
								publishedAt: null,
							}),
						),
			)

			async function refresh(listedIds: string[], id = channelId): Promise<void> {
				mockRssEntries(listedIds, new Date(Date.now() - 24 * 3_600_000).toISOString())
				const spy = mockTab(async () => ({ videos: tabIds.map((tabId) => tabNode(tabId)) }))
				await refreshChannel(id, { streams: false, db: tabDb, fetchFromYoutube: player })
				spy.mockRestore()
			}

			beforeAll(async () => {
				for (const [id, hoursAgo] of [
					[unlistedId, 2],
					[deletedId, 3],
					[publicId, 4],
					[beforeRssId, 48],
				] as const) {
					upsertVideo(
						{
							id,
							channelId,
							title: 'Stored while public',
							publishedAt: new Date(Date.now() - hoursAgo * 3_600_000),
						},
						tabDb,
					)
				}

				await refresh(fullFeed)
				await refresh(fullFeed)
			})

			it('marks the unlisted copy and the deleted one, and keeps the public ones', () => {
				expect([unlistedId, deletedId, publicId, reuploadId].map((id) => availability(id))).toEqual(
					[
						{ unlisted: true, unavailable: false },
						{ unlisted: false, unavailable: true },
						{ unlisted: false, unavailable: false },
						{ unlisted: false, unavailable: false },
					],
				)
			})

			it('asks the player once about each, and never about one older than the RSS feed', () => {
				const asked = player.mock.calls.map(([id]) => id).filter((id) => !fullFeed.includes(id))

				expect(asked.toSorted()).toEqual([deletedId, unlistedId, publicId].toSorted())
			})

			it('clears the mark when the channel lists the video again', async () => {
				await refresh([...fullFeed, unlistedId])

				expect(availability(unlistedId)).toEqual({ unlisted: false, unavailable: false })
			})

			it('brings back an upload marked gone once it is listed and plays again', async () => {
				gone.delete(deletedId)
				tabIds.push(deletedId)

				await refresh(fullFeed)

				expect(availability(deletedId)).toEqual({ unlisted: false, unavailable: false })
			})

			it('marks a first copy that was made private, by the refusal the player really sends', async () => {
				const privateChannelId = 'UCprivatecopy00000000j00'
				const privateId = 'privateCopy'
				upsertVideo(
					{
						id: privateId,
						channelId: privateChannelId,
						title: 'Stored while public',
						publishedAt: new Date(Date.now() - 48 * 3_600_000),
					},
					tabDb,
				)

				const refusal = youtubePlayerInfoFactory.build({
					playability_status: { status: 'LOGIN_REQUIRED', reason: 'Private video' },
				})

				refusal.basic_info.id = undefined
				refusal.basic_info.channel = null

				const getBasicInfo = mock<PlayerLoader>().mockResolvedValue(refusal)

				mockRssEntries(['privateNew1'])
				const spy = mockTab(async () => ({ videos: [tabNode('privateNew1')] }), getBasicInfo)

				await refreshChannel(privateChannelId, { streams: false, db: tabDb })
				await refreshChannel(privateChannelId, { streams: false, db: tabDb })
				spy.mockRestore()

				expect(availability(privateId)).toEqual({ unlisted: false, unavailable: true })
				expect(getBasicInfo.mock.calls).toEqual([[privateId]])
			})

			it('stops storing an ended stream as live once the channel no longer lists it', async () => {
				const streamChannelId = 'UCendedstream00000000k00'
				const endedId = 'endedStream'
				const scheduledId = 'nextStream1'

				for (const [id, scheduledAt] of [
					[endedId, null],
					[scheduledId, new Date(Date.now() + 3_600_000)],
				] as const) {
					upsertVideo(
						{
							id,
							channelId: streamChannelId,
							title: 'Stored while live',
							type: 'livestream',
							scheduledAt,
							publishedAt: new Date(Date.now() - 80 * 24 * 3_600_000),
						},
						tabDb,
					)
				}

				/* As many newer uploads as one refresh asks about, all due again: they must not push it out. */
				const dueAgain = Array.from({ length: 5 }, (_, index) => `dueAgain${index}00`)

				for (const id of dueAgain) {
					upsertVideo(
						{
							id,
							channelId: streamChannelId,
							title: 'Still public',
							type: 'video',
							publishedAt: new Date(Date.now() - 3_600_000),
						},
						tabDb,
					)
					tabDb
						.insert(videoDetailsTable)
						.values({ videoId: id, fetchedAt: new Date(Date.now() - 2 * 3_600_000) })
						.run()
				}

				const endedPlayer = mock(async (id: string) =>
					videoInfoFactory.build({
						id,
						channelId: streamChannelId,
						type: id === endedId ? 'vod' : 'video',
						unlisted: id === endedId,
					}),
				)

				mockRssEntries(['listedVid01'])
				const spy = mockTab(async () => ({ videos: [tabNode('listedVid01')] }))
				await refreshChannel(streamChannelId, {
					streams: false,
					db: tabDb,
					fetchFromYoutube: endedPlayer,
				})
				spy.mockRestore()

				const types = tabDb
					.select({ id: videosTable.id, type: videosTable.type, unlisted: videosTable.unlisted })
					.from(videosTable)
					.where(eq(videosTable.channelId, streamChannelId))
					.all()

				expect(types).toContainEqual({ id: endedId, type: 'vod', unlisted: true })
				expect(endedPlayer.mock.calls).toHaveLength(5)
				expect(endedPlayer.mock.calls.flat()).not.toContain(scheduledId)
			})

			it('marks the first copy of a channel whose only listed video is its reupload', async () => {
				const smallChannelId = 'UCsmallchannel0000000i00'
				upsertVideo(
					{
						id: onlyVideoId,
						channelId: smallChannelId,
						title: 'Stored while public',
						publishedAt: new Date(Date.now() - 48 * 3_600_000),
					},
					tabDb,
				)

				await refresh(['onlyVideo02'], smallChannelId)

				expect(availability(onlyVideoId)).toEqual({ unlisted: true, unavailable: false })
			})
		})

		it('rejects when both RSS and the tab fail, and rethrows a tab ChannelError', async () => {
			mockRssDown()

			const failingTab = mockTab(mock<TabLoader>().mockRejectedValue(new Error('tab down')))

			const [bothFailed] = await Promise.allSettled([
				refreshChannel('UCbothfailing0000000000e', { streams: false, db: tabDb }),
			])

			failingTab.mockRestore()

			// oxlint-disable-next-line typescript/no-unsafe-argument, typescript/no-unsafe-type-assertion, anti-slop/require-safety-comment-for-type-assertion
			const goneChannel = spyOn(youtubeModule, 'youtube').mockResolvedValue({
				getChannel: mock<ChannelLoader>().mockRejectedValue(
					new Utils.ChannelError('This channel does not exist.'),
				),
				// oxlint-disable-next-line typescript/no-explicit-any
			} as any)

			const [gone] = await Promise.allSettled([
				refreshChannel('UCgonechannel000000000f0', { streams: false, db: tabDb }),
			])

			goneChannel.mockRestore()

			expect(bothFailed).toMatchObject({ status: 'rejected', reason: { message: 'tab down' } })
			expect(gone.status === 'rejected' && gone.reason).toBeInstanceOf(Utils.ChannelError)
		})
	})
})
