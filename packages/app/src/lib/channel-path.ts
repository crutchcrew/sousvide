/**
 * The channel's canonical page: `/@handle` (URL-encoded), or `/channel/<id>` for a channel
 * without a handle.
 */
export function channelPath(channel: { id: string; handle: string | null }): string {
	return channel.handle === null
		? `/channel/${channel.id}`
		: `/@${encodeURIComponent(channel.handle)}`
}
