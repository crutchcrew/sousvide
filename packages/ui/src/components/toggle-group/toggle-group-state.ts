import { createContext } from 'svelte'

/** What a `ToggleGroup` shares with its items: the radio name, the selected value and the group's input state. */
export interface ToggleGroupState {
	readonly name: string
	readonly value: string | null
	readonly disabled: boolean
	readonly required: boolean
	readonly form: string | undefined
	select: (value: string) => void
}

export const [getToggleGroup, setToggleGroup] = createContext<ToggleGroupState>()
