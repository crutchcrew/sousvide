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

interface Refusal {
	/** Whether the failure is about the address, so a new one may help. */
	refused: (error: Error) => boolean
	rotate: (reason: string) => Promise<boolean>
}

/**
 * Runs a YouTube request, and once more when YouTube refused the address and the proxy then got a new
 * one. A rotation that ran since the request began already changed the refused address, so then none is
 * asked for. `label` names the request in the rotation's log line.
 */
async function retryAfterRotation<T>(
	label: string,
	attempt: () => Promise<T>,
	{ refused, rotate }: Refusal,
): Promise<T> {
	const mark = rotationMark()

	try {
		return await attempt()
	} catch (error) {
		if (!(error instanceof Error) || !refused(error)) {
			throw error
		}

		if (overlapsRotation(mark)) {
			await rotationSettled()
		} else if (!(await rotate(`${label}: ${error.message}`))) {
			throw error
		}

		return attempt()
	}
}

/** Retries a video's metadata or player request that met the bot check on a new address. */
export async function retryOnNewAddress<T>(label: string, attempt: () => Promise<T>): Promise<T> {
	return retryAfterRotation(label, attempt, {
		refused: (error) => error instanceof YoutubeBlockedError && error.botCheck,
		rotate: async (reason) => requestProxyRotation(reason),
	})
}

/**
 * Retries a search that Google refused on a new address. Videos may still play on the refused one, so
 * searches get fewer rotations, and none while someone may be watching.
 */
export async function retrySearchOnNewAddress<T>(attempt: () => Promise<T>): Promise<T> {
	return retryAfterRotation('search', attempt, {
		refused: isRefusedAddress,
		rotate: async (reason) => requestProxyRotation(reason, { forSearch: true }),
	})
}
