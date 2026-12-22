export const AIRPLAY_TARGET_EVENT = 'webkitcurrentplaybacktargetiswirelesschanged'

export const AIRPLAY_MIME = 'application/vnd.apple.mpegurl'

/** How long a wireless → false flip must hold before the engine returns to Shaka (youtube.com uses the same). */
export const AIRPLAY_RETURN_DELAY_MS = 2000

/** True while the element plays to an AirPlay target (WebKit only). */
export function isWirelessTarget(video: HTMLVideoElement): boolean {
	return (
		'webkitCurrentPlaybackTargetIsWireless' in video &&
		video.webkitCurrentPlaybackTargetIsWireless === true
	)
}

/** Whether the browser plays an HLS playlist set as the element's `src` (Safari, and some Chromium builds). */
export function playsHlsNatively(video: HTMLVideoElement): boolean {
	return video.canPlayType(AIRPLAY_MIME) !== ''
}
