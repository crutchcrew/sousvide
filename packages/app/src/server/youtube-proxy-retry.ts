import { YoutubeBlockedError } from './youtube'
import { requestProxyRotation } from './youtube-proxy-rotation'

/**
 * Runs a YouTube request, and once more when it met the bot check and the proxy then got a new
 * address. `label` names the request in the rotation's log line.
 */
export async function retryOnNewAddress<T>(label: string, attempt: () => Promise<T>): Promise<T> {
	try {
		return await attempt()
	} catch (error) {
		if (
			error instanceof YoutubeBlockedError &&
			error.botCheck &&
			(await requestProxyRotation(`${label}: ${error.message}`))
		) {
			return attempt()
		}

		throw error
	}
}
