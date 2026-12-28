/**
 * The channel's canonical page: `/@handle` (URL-encoded), or `/channel/<id>` for a channel
 * without a handle.
 */
export function channelPath({ id, handle }: { id: string; handle?: string | null }): string {
	return handle === null || handle === undefined || handle === ''
		? `/channel/${id}`
		: `/@${encodeURIComponent(handle)}`
}
