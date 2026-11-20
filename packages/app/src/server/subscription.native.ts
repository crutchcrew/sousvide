import type { VideoUrlOptions } from './invidious/video-formats'
import type { Subscription } from './user'
import { signedAvatarUrl } from './video.native'

export interface NativeSubscription {
	id: string
	name: string
	/** YouTube @handle without the leading "@". */
	handle: string | null
	/** A signed `/ggpht/` URL on this instance. */
	avatar: string | null
	subscribedAt: Date
}

/** A subscription as `GET /api/subscriptions` lists it and `PUT /api/subscriptions/:channelId` answers it. */
export function nativeSubscription(
	subscription: Subscription,
	options: Pick<VideoUrlOptions, 'origin' | 'now'>,
): NativeSubscription {
	return {
		id: subscription.channelId,
		name: subscription.displayName,
		handle: subscription.handle,
		avatar: signedAvatarUrl(subscription.avatarUrl, options),
		subscribedAt: subscription.subscribedAt,
	}
}
