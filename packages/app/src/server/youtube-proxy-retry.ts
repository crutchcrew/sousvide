import { isRefusedAddress, YoutubeBlockedError } from './youtube'
import {
	overlapsRotation,
	requestProxyRotation,
	rotationMark,
	rotationSettled,
} from './youtube-proxy-rotation'

/**
 * Runs a request whose answer only works from the address that asked for it, such as stream URLs,
 * and once more when the address changed before the answer was complete.
 */
export async function onOneAddress<T>(attempt: () => Promise<T>): Promise<T> {
	await rotationSettled()
	const mark = rotationMark()
	const answer = await attempt()

	if (!overlapsRotation(mark)) {
		return answer
	}

	await rotationSettled()

	return attempt()
}

/**
 * Runs a YouTube request, and once more when YouTube refused the address (the bot check, or Google's
 * "Sorry..." page) and the proxy then got a new one. A rotation that ran since the request began already
 * changed the refused address, so then none is asked for. `label` names the request in the rotation's
 * log line.
 */
export async function retryOnNewAddress<T>(label: string, attempt: () => Promise<T>): Promise<T> {
	const mark = rotationMark()

	try {
		return await attempt()
	} catch (error) {
		const botCheck = error instanceof YoutubeBlockedError && error.botCheck

		if (!(error instanceof Error) || (!botCheck && !isRefusedAddress(error))) {
			throw error
		}

		if (overlapsRotation(mark)) {
			await rotationSettled()
		} else if (!(await requestProxyRotation(`${label}: ${error.message}`))) {
			throw error
		}

		return attempt()
	}
}
