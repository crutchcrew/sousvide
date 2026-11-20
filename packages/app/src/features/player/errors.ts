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
