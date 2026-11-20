import { Factory } from 'fishery'

import type { PreparedSegment } from '#/features/player/client/sponsorblock-segments'

/** A sponsor segment from 30 s to 60 s with the skip button on and nothing drawn, the default viewer's setting. */
export const preparedSegmentFactory = Factory.define<PreparedSegment>(({ sequence }) => ({
	id: `segment-${sequence}`,
	category: 'sponsor',
	action: 'skip',
	drawn: false,
	button: true,
	start: 30,
	end: 60,
}))
