import { createInvariant, type Invariant } from '@crutchcrew/invariant/strict'

class UIError extends Error {
	public override name = 'UIError'
}

export const uiInvariant: Invariant = createInvariant(UIError)
