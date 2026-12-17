import { playerInvariant } from '@sousvide/player/errors'
import type { SabrReload } from '@sousvide/player/playback'
import { ReloadPlaybackContext } from 'googlevideo/protos'
import { YT } from 'youtubei.js'

import { playbackInnertube } from './innertube'
import { mintPoToken } from './po-token'
import { fetchWebPlayer, toUnplayable } from './resolve'

/**
 * Refreshes a running SABR session: googlevideo asks the player to reload its player response
 * (`reloadPlaybackContext`), which yields a fresh streaming URL and ustreamer config.
 * `reloadPlaybackContext` is the base64 of the protobuf message the SABR adapter hands over; the
 * client encodes it with shaka's `toBase64`, which is URL-safe, so both alphabets are accepted.
 */
export async function reloadSabr(
	videoId: string,
	reloadPlaybackContext: string,
): Promise<SabrReload> {
	const bytes = Uint8Array.fromBase64(
		reloadPlaybackContext.replaceAll('-', '+').replaceAll('_', '/'),
	)

	const context = ReloadPlaybackContext.decode(bytes)
	const innertube = await playbackInnertube()
	const poToken = await mintPoToken(videoId).catch(() => null)

	const response = await fetchWebPlayer(innertube, videoId, poToken, context)

	// oxlint-disable-next-line anti-slop/require-safety-comment-for-type-assertion
	const status = (response.data as { playabilityStatus?: { status?: string; reason?: string } })
		.playabilityStatus

	if (status?.status !== 'OK') {
		throw toUnplayable(status)
	}

	const videoInfo = new YT.VideoInfo(
		[response],
		innertube.actions,
		crypto.randomUUID().replaceAll('-', '').slice(0, 12),
	)

	const streamingUrl = videoInfo.streaming_data?.server_abr_streaming_url

	const ustreamerConfig =
		videoInfo.player_config?.media_common_config.media_ustreamer_request_config
			?.video_playback_ustreamer_config

	playerInvariant(
		// oxlint-disable-next-line typescript/strict-boolean-expressions
		streamingUrl && ustreamerConfig,
		'The reloaded player response has no SABR streaming data',
	)

	return {
		// oxlint-disable-next-line typescript/no-non-null-assertion
		streamingUrl: await innertube.session.player!.decipher(streamingUrl),
		ustreamerConfig,
	}
}
