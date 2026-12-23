import { invariant } from '@crutchcrew/invariant'
import { eq } from 'drizzle-orm'

import type { AislistReportState } from '#/lib/aislist-report'

import { isAislistChannel } from './aislist'
import { removeRedundantExclusions } from './aislist-exclusions'
import { getChannelsInfo } from './channel'
import { config } from './config'
import { db as defaultDb } from './db'
import { aislistChannelsTable, aislistReportsTable } from './db/schema/aislist'
import { usersTable } from './db/schema/users'
import type { LibraryDb as Db } from './db/types'
import { HttpError } from './http-error'
import { checkLimits, LIMITS } from './limits'
import { toUser } from './user'

const TIMEOUT_MS = 10_000

const RATE_LIMIT_PAUSE_MS = 60 * 60_000

const BAN_PAUSE_MS = 24 * 60 * 60_000

/** The name reports go under on AiSList's public leaderboard: the app's, never an account's. */
const SUBMITTER = 'sousvide'

/** AiSList limits and bans by address, so its refusal pauses reports for the whole instance. */
let pausedUntil = 0

/** Reports on their way, so two people reporting one channel at once send it once. */
const sending = new Map<string, Promise<ReportOutcome>>()

interface Refusal {
	/** Seconds until a report may be tried again. */
	retryAfter: number
}

/** Null once AiSList has the report. */
type ReportOutcome = Refusal | null

interface Report {
	userId: string
	channelId: string
	/** The video sent along as evidence. */
	videoId: string
}

interface ReportOptions {
	db?: Db
	fetch?: (url: string, init: RequestInit) => Promise<Response>
	url?: string | null
}

/** Lets reports go out again after a refusal paused them. */
export function resumeAislistReports(): void {
	pausedUntil = 0
}

function isReported(channelId: string, db: Db): boolean {
	return (
		db
			.select({ channelId: aislistReportsTable.channelId })
			.from(aislistReportsTable)
			.where(eq(aislistReportsTable.channelId, channelId))
			.get() !== undefined
	)
}

/** Null while reporting is off. */
export function aislistReportState(
	channelId: string,
	{ db = defaultDb, url = config.aislistReportUrl }: Pick<ReportOptions, 'db' | 'url'> = {},
): AislistReportState | null {
	if (url === null) {
		return null
	}

	if (isAislistChannel(channelId, db)) {
		return 'listed'
	}

	return isReported(channelId, db) ? 'reported' : 'open'
}

/** What's left of the pause, if there is one. */
function paused(): Refusal | null {
	const left = pausedUntil - Date.now()

	return left > 0 ? { retryAfter: Math.ceil(left / 1000) } : null
}

/* A report that was already on its way can be refused after a ban; that doesn't shorten the ban's pause. */
function pause(ms: number): Refusal | null {
	pausedUntil = Math.max(pausedUntil, Date.now() + ms)

	return paused()
}

/** Throws the 404 of a switched-off endpoint while reporting is off. */
export function requireAislistReporting(
	url: string | null = config.aislistReportUrl,
): asserts url is string {
	if (url === null) {
		throw new HttpError(404, 'NOT_FOUND', 'Not found')
	}
}

/** Posts the report the way AiSList's own extension does. Throws `HttpError(502)` when it didn't take it. */
async function post(
	url: string,
	{ handle, videoId }: { handle: string; videoId: string },
	fetchReport: NonNullable<ReportOptions['fetch']>,
): Promise<ReportOutcome> {
	let response: Response

	try {
		response = await fetchReport(url, {
			method: 'POST',
			headers: { 'content-type': 'application/json; charset=utf-8', 'user-agent': 'sousvide' },
			body: JSON.stringify({
				channel_handle: `@${handle}`,
				video_url: `https://www.youtube.com/watch?v=${videoId}`,
				username: SUBMITTER,
			}),
			redirect: 'error',
			signal: AbortSignal.timeout(TIMEOUT_MS),
		})
		await response.body?.cancel()
	} catch (error) {
		invariant.warn('[aislist] report failed:', error)
		throw new HttpError(502, 'AISLIST_UNREACHABLE', "AiSList can't be reached. Try again later")
	}

	// 409: someone else reported the channel already, which is as good as reporting it.
	if (response.ok || response.status === 409) {
		return null
	}

	invariant.warn(`[aislist] report answered ${response.status}`)

	if (response.status === 429) {
		return pause(RATE_LIMIT_PAUSE_MS)
	}

	if (response.status === 403) {
		return pause(BAN_PAUSE_MS)
	}

	throw new HttpError(502, 'AISLIST_REFUSED', "AiSList didn't accept the report. Try again later")
}

async function send(
	{ userId, channelId, videoId }: Report,
	{ db, fetch: fetchReport, url }: Required<ReportOptions> & { url: string },
): Promise<ReportOutcome> {
	const channels = await getChannelsInfo([channelId], { db })
	const handle = channels.get(channelId)?.handle ?? null

	if (handle === null) {
		throw new HttpError(422, 'NO_HANDLE', "This channel has no handle, so AiSList can't list it")
	}

	// Checked after the lookup, during which another report can start the pause.
	const pausing = paused()

	if (pausing !== null) {
		return pausing
	}

	const retryAfter = checkLimits([
		'instance:aislist-reports',
		LIMITS.aislistReportsGlobal,
		'instance',
	])

	const outcome =
		retryAfter === null ? await post(url, { handle, videoId }, fetchReport) : { retryAfter }

	if (outcome === null) {
		db.insert(aislistReportsTable).values({ channelId, userId }).onConflictDoNothing().run()
	}

	return outcome
}

/**
 * Reports a channel to AiSList, whose volunteers review it before listing it. A channel reported
 * from here before isn't sent again. Throws an `HttpError` when reporting is off, the channel is
 * listed or can't be, or AiSList doesn't take the report.
 */
export async function reportToAislist(
	report: Report,
	{ db = defaultDb, fetch: fetchReport = fetch, url = config.aislistReportUrl }: ReportOptions = {},
): Promise<ReportOutcome> {
	requireAislistReporting(url)

	const { channelId } = report

	if (isAislistChannel(channelId, db)) {
		throw new HttpError(409, 'ALREADY_LISTED', 'This channel is already on AiSList')
	}

	if (isReported(channelId, db)) {
		return null
	}

	const current = sending.get(channelId)

	if (current !== undefined) {
		return current
	}

	const started = send(report, { db, fetch: fetchReport, url }).finally(() => {
		sending.delete(channelId)
	})

	sending.set(channelId, started)

	return started
}

/**
 * Drops the reports whose channel made it onto the stored list, along with the reporter's "Don't
 * recommend channel" mark where the list now does its job. Returns how many were dropped.
 */
export function settleAislistReports(db: Db = defaultDb): number {
	const settled = db
		.select({ channelId: aislistReportsTable.channelId, user: usersTable })
		.from(aislistReportsTable)
		.innerJoin(
			aislistChannelsTable,
			eq(aislistChannelsTable.channelId, aislistReportsTable.channelId),
		)
		.innerJoin(usersTable, eq(usersTable.id, aislistReportsTable.userId))
		.all()

	for (const { channelId, user } of settled) {
		removeRedundantExclusions(toUser(user), { channelId, db })
		db.delete(aislistReportsTable).where(eq(aislistReportsTable.channelId, channelId)).run()
	}

	return settled.length
}
