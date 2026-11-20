import { faker } from '@faker-js/faker'
import { Factory } from 'fishery'

import type { VideoCardData } from '#/lib/video-card'

export const feedCardFactory = Factory.define<
	VideoCardData,
	{ channelId?: (sequence: number) => string }
>(({ sequence, transientParams }) => ({
	id: `${sequence}`.padStart(11, '0'),
	title: faker.lorem.sentence(),
	type: 'video',
	duration: 10,
	views: 0,
	publishedAt: Date.UTC(2026, 0, 1) + sequence,
	scheduledAt: null,
	startedAt: null,
	membersOnly: false,
	channel: {
		id: transientParams.channelId?.(sequence) ?? `UC${`${sequence}`.padStart(22, '0')}`,
		handle: null,
		displayName: faker.company.name(),
		avatarUrl: null,
	},
}))
