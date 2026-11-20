import type { QueueItem } from './queue'
import { isVideoId } from './video-query'

/* The queue lives in sessionStorage: it follows the tab, and a new tab starts empty. */
const ADHOC_KEY = 'sousvide_queue'

const SHUFFLE_KEY = 'sousvide_queue_shuffle'

const LOOP_KEY = 'sousvide_queue_loop'

const LIST_KEY = 'sousvide_queue_list'

const ORDER_KEY = 'sousvide_queue_order'

/** Fired on `window` when the ad-hoc queue changes, so an open queue panel can refresh. */
export const QUEUE_CHANGED = 'queue:changed'

export interface QueueMode {
	shuffle: boolean
	loop: boolean
	/** The playlist `order` belongs to; a different list starts unshuffled. */
	list: string | null
	/** Video ids in shuffled order while `shuffle` is on. */
	order: string[] | null
}

/* Storage is only a convenience: anything missing, blocked or unparsable reads as empty. */
function read(key: string): string {
	try {
		return sessionStorage.getItem(key) ?? ''
	} catch {
		return ''
	}
}

function write(key: string, value: string): void {
	try {
		sessionStorage.setItem(key, value)
	} catch {
		// Storage is only a convenience.
	}
}

export function readAdhoc(): QueueItem[] {
	try {
		const parsed = JSON.parse(read(ADHOC_KEY) || '[]')

		if (!Array.isArray(parsed)) {
			return []
		}

		const items = parsed.flatMap((item): QueueItem[] =>
			item instanceof Object &&
			'id' in item &&
			'title' in item &&
			'channel' in item &&
			'duration' in item
				? [
						{
							id: String(item.id),
							title: String(item.title),
							channel: String(item.channel),
							duration: Number(item.duration) || null,
						},
					]
				: [],
		)

		return items.filter((item) => isVideoId(item.id))
	} catch {
		return []
	}
}

export function writeAdhoc(items: QueueItem[]): void {
	write(ADHOC_KEY, JSON.stringify(items))
	globalThis.dispatchEvent(new Event(QUEUE_CHANGED))
}

/** "Add to queue": appends to the ad-hoc queue; true when added, false for a duplicate. */
export function addToQueue(item: QueueItem): boolean {
	const items = readAdhoc()

	if (items.some((queued) => queued.id === item.id)) {
		return false
	}

	writeAdhoc([...items, item])

	return true
}

export function readMode(): QueueMode {
	const order = read(ORDER_KEY)

	return {
		shuffle: read(SHUFFLE_KEY) === 'on',
		loop: read(LOOP_KEY) === 'on',
		list: read(LIST_KEY) || null,
		order: order ? order.split(',') : null,
	}
}

export function writeMode(mode: QueueMode): void {
	write(SHUFFLE_KEY, mode.shuffle ? 'on' : 'off')
	write(LOOP_KEY, mode.loop ? 'on' : 'off')
	write(LIST_KEY, mode.list ?? '')
	write(ORDER_KEY, mode.order?.join(',') ?? '')
}
