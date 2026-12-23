import { CryptoHasher } from 'bun'

import { db } from '../db'
import { createAirplayUrls } from './airplay-urls'
import { loadAuthSecrets } from './secrets'
import { createSigner } from './signed-urls'
import { createTickets } from './tickets'
import { createTokenService } from './tokens'

const secrets = await loadAuthSecrets()

export const tokenService = createTokenService({ db, secrets })

/** Signed playback tickets for anonymous use in public mode. */
export const tickets = await createTickets({ secrets })

/** Signed AirPlay receiver URLs, verified without a browser cookie or ticket. */
export const airplayUrls = await createAirplayUrls({ secrets })

/** Separate HMAC context for Invidious media; derived once at startup. */
export const invidiousMediaSigner = await createSigner({
	secrets,
	info: 'sousvide invidious media v1',
	maxTtlSeconds: 6 * 60 * 60,
})

/** Ties YouTube's token for the next videos of a playlist to that playlist, in the web page's cursor. */
export const playlistCursorSigner = await createSigner({
	secrets,
	info: 'sousvide playlist cursor v1',
	maxTtlSeconds: 30 * 24 * 60 * 60,
})

/** Cache credentials without retaining a password or an unkeyed password hash in memory. */
export function credentialCacheKey(header: string): string {
	return new CryptoHasher('sha256', secrets[0]).update(header).digest('hex')
}
