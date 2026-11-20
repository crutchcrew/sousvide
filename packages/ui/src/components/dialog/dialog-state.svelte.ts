import { getContext, setContext } from 'svelte'

const key = Symbol('dialog')

/**
 * What a `Dialog` shares with its parts: the id prefix its `DialogTitle` and `DialogDescription`
 * take, so the `<dialog>` is labelled without the call site wiring ids, and whether a description
 * is rendered, so it never points `aria-describedby` at a missing element. Astro renders each child
 * in isolation (no shared context), so there the call site passes `id`/`aria-labelledby` itself.
 */
export class DialogState {
	public readonly id: string

	public hasDescription = $state(false)

	public constructor(id: string) {
		this.id = id
	}
}

export function setDialog(state: DialogState): void {
	setContext(key, state)
}

export function getDialog(): DialogState | undefined {
	return getContext<DialogState | undefined>(key)
}
