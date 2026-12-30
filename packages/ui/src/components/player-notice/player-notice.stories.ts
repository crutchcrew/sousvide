import { formatCountdown } from '../../format'
import { defineStories } from '../../stories/define-stories'
import PlayerNoticeExample from './player-notice.example.astro'

const { meta, story } = defineStories(PlayerNoticeExample)

export default meta

const scheduledAt = Date.UTC(2026, 9, 12, 18)

const now = scheduledAt - 26 * 3_600_000

export const UpcomingStream = story({
	title: 'Upcoming stream',
	description: 'The upcoming-stream notice from PageWatchUpcoming at 390, 768 and 1440 px.',
	args: {
		title: 'Upcoming stream',
		headline: `Starts in ${formatCountdown(scheduledAt, 'en', now)}`,
		description: 'Sunday, October 12, 2026 at 6:00 PM UTC',
		poster: '/social-preview.png',
		icon: 'clock',
	},
})

export const MembersOnly = story({
	title: 'Members only',
	description: 'The members-only notice from PageWatchMembers at 390, 768 and 1440 px.',
	args: {
		title: 'Members only',
		headline: 'Join this channel to watch',
		description: 'This video is available to channel members only.',
		poster: '/social-preview.png',
		icon: 'lock',
	},
})
