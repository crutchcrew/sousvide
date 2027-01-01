import type { VideoCardData } from './video-card'

/** One entry of the watch queue: just what the panel shows. */
export interface QueueItem {
	id: string
	title: string
	/** YouTube's title, set only when `title` is the one DeArrow users voted for. */
	originalTitle?: string
	channel: string
	/** Seconds; null for live streams. */
	duration: number | null
}

/** What a card or a playlist row knows of whether its video can be watched. */
interface Availability {
	membersOnly: boolean
	/** A card is only made for a video that exists, so it doesn't say. */
	unavailable?: boolean
	/** When an upcoming stream or premiere starts, as epoch ms or a date. */
	scheduledAt: number | Date | null
}

/**
 * Whether a queue may hold the video. One for channel members, one that is gone and one that hasn't
 * started would each stop it. A start that has passed counts as started: a stored row keeps the date
 * until the video is next looked up.
 */
export function isQueueable(
	{ membersOnly, unavailable = false, scheduledAt }: Availability,
	now = Date.now(),
): boolean {
	return !membersOnly && !unavailable && (scheduledAt === null || scheduledAt.valueOf() <= now)
}

/** A playlist id as `list=` carries it; anything else is a 400. */
// oxlint-disable-next-line eslint/require-unicode-regexp
const LIST_ID = /^[A-Za-z0-9_-]{2,64}$/

export function isListId(value: string): boolean {
	return LIST_ID.test(value)
}

const YOUTUBE_PREFIXES = ['PL', 'UU', 'OL', 'FL']

/** Whether the id has the prefix of a playlist loaded from YouTube. Mixes (RD…) aren't supported. */
export function hasYoutubeListPrefix(value: string): boolean {
	return YOUTUBE_PREFIXES.some((prefix) => value.startsWith(prefix))
}

/** The /watch URL that plays `id` inside `list`, if any. */
export function queueWatchUrl(id: string, list: string | null): string {
	return list !== null && list !== ''
		? `/watch?v=${id}&list=${encodeURIComponent(list)}`
		: `/watch?v=${id}`
}

/** Fisher-Yates over a copy of `ids`, with `first` (if present) pinned to the front. */
export function shuffleIds(
	ids: string[],
	first: string,
	random: () => number = Math.random,
): string[] {
	const rest = ids.filter((id) => id !== first)

	for (let index = rest.length - 1; index > 0; index -= 1) {
		const other = Math.floor(random() * (index + 1))

		rest.splice(index, 1, ...rest.splice(other, 1, rest[index] ?? ''))
	}

	return ids.includes(first) ? [first, ...rest] : rest
}

/** The playlist items in play order: `order` (a shuffle) when set, the list order otherwise. */
export function playOrder(items: QueueItem[], order: string[] | null): QueueItem[] {
	if (!order) {
		return items
	}

	const byId = new Map(items.map((item) => [item.id, item]))

	return order.flatMap((id) => byId.get(id) ?? [])
}

/**
 * What plays after `currentId`: the ad-hoc queue first, then the rest of the playlist in play
 * order, wrapping to the start when `loop` is on. Null at the end of the line.
 */
export function nextItem({
	adhoc,
	sequence,
	currentId,
	loop,
}: {
	adhoc: QueueItem[]
	sequence: QueueItem[]
	currentId: string
	loop: boolean
}): QueueItem | null {
	if (adhoc.length > 0) {
		return adhoc[0]
	}

	const index = sequence.findIndex((item) => item.id === currentId)

	if (index === -1) {
		return null
	}

	return sequence[index + 1] ?? (loop ? (sequence[0] ?? null) : null)
}

/** What the autoplay pick reads of a related video: a slice of the card every list uses. */
type RelatedVideo = Pick<
	VideoCardData,
	'id' | 'title' | 'originalTitle' | 'type' | 'duration' | 'scheduledAt'
> & {
	channel: Pick<VideoCardData['channel'], 'id' | 'displayName'>
}

/**
 * What Autoplay plays after `currentId` when the queue and the playlist have nothing next: the first
 * related video that is a regular video. A short, a live stream and an upcoming one are passed over
 * (the last two come without a duration), and so are the current video and whatever the viewer hid,
 * as a video or by its channel. Null when nothing is left.
 */
export function relatedItem(
	related: RelatedVideo[],
	{
		currentId,
		hidden,
	}: {
		currentId: string
		/** The ids the viewer hid; null for a guest. */
		hidden: { videos: ReadonlySet<string>; channels: ReadonlySet<string> } | null
	},
): QueueItem | null {
	const next = related.find(
		(video) =>
			video.id !== currentId &&
			(video.type === 'video' || video.type === 'vod') &&
			video.duration !== null &&
			video.scheduledAt === null &&
			hidden?.videos.has(video.id) !== true &&
			(video.channel.id === null || hidden?.channels.has(video.channel.id) !== true),
	)

	return next
		? {
				id: next.id,
				title: next.title,
				/* Left out rather than undefined, which an island's props turn into null. */
				...(next.originalTitle !== undefined && { originalTitle: next.originalTitle }),
				channel: next.channel.displayName,
				duration: next.duration,
			}
		: null
}
