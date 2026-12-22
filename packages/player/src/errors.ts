import { createInvariant, type Invariant } from '@crutchcrew/invariant'

/**
 * Every player failure (browser support, playback resolution, SABR, PO tokens, DRM) is a
 * `PlayerError`, so callers and logs can tell player problems apart from the rest. Shared by the
 * client and server halves of the player; keep it free of server-only imports.
 */
export class PlayerError extends Error {
	public override name = 'PlayerError'
}

// The explicit type is required: TypeScript only narrows through assertion functions whose
// declaration has a type annotation (TS2775).
export const playerInvariant: Invariant = createInvariant(PlayerError)

/** A playback lookup failed, or was refused for a reason the viewer can't act on. */
export const LOAD_FAILED = 'Could not load the video. Try again.'

/** The server stopped granting the page access to the video. */
export const SESSION_EXPIRED = 'Your viewing session expired. Reload the page to keep watching.'

/** A live stream without DASH, in a browser that can't play HLS itself. */
export const HLS_UNSUPPORTED =
	"This live stream is only available as HLS, which this browser can't play. Try Safari."
