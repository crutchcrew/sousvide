import en from '../../../../messages/en.json'
import ru from '../../../../messages/ru.json'
import type { Dictionary } from '../shared/dictionary-types'

/** The fallback's catalog: the same files Paraglide compiles. A missing key fails the type check. */
export const dictionaries = { en, ru } satisfies Record<string, Dictionary>
