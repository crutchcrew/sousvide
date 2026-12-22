import { YoutubeBlockedError } from './youtube'
import {
	overlapsRotation,
	requestProxyRotation,
	rotationMark,
	rotationSettled,
} from './youtube-proxy-rotation'

/**
 * Whether a request that began at `mark` and met the bot check is worth sending again. A rotation
 * that ran since then already changed the address the answer was about; otherwise this asks for one.
 */
export async function newAddressSince(mark: number, reason: string): Promise<boolean> {
	if (!overlapsRotation(mark)) {
		return requestProxyRotation(reason)
	}

	await rotationSettled()

	return true
}

/**
 * Runs a YouTube request, and once more when it met the bot check and the proxy then got a new
 * address. `label` names the request in the rotation's log line.
 */
export async function retryOnNewAddress<T>(label: string, attempt: () => Promise<T>): Promise<T> {
	const mark = rotationMark()

	try {
		return await attempt()
	} catch (error) {
		if (
			error instanceof YoutubeBlockedError &&
			error.botCheck &&
			(await newAddressSince(mark, `${label}: ${error.message}`))
		) {
			return attempt()
		}

		throw error
	}
}
