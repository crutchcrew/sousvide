import type { CountInputs } from '#/lib/plural'
import { localizeAge } from '#/lib/youtube-age'
import { parseViewCount } from '#/server/youtube'

import { compactCount, exactCount } from './format'
import * as m from './paraglide/messages'
import { getLocale } from './paraglide/runtime'

const COUNT = /^(?<amount>\d[\d.,]*[KMB]?) (?<noun>subscriber|video|view|vote)s?$/u

const MESSAGES = new Map<string | undefined, (inputs: CountInputs) => string>([
	['subscriber', m.subscribers_count],
	['video', m.videos_count],
	['view', m.views_count],
	['vote', m.votes_count],
])

/**
 * A count or an age that YouTube wrote in English ("1.23M subscribers", "3 days ago") in the request's
 * language. Any other text stays as it is.
 */
export function localizeYoutubeText(text: string): string {
	const { amount = '', noun } = COUNT.exec(text)?.groups ?? {}
	const message = MESSAGES.get(noun)

	if (message === undefined) {
		return localizeAge(text, getLocale())
	}

	const count = parseViewCount(amount)

	return message(/[KMB]$/u.test(amount) ? compactCount(count) : exactCount(count))
}
