import { createContext } from 'svelte'

import type { PluralMessage } from '#/lib/plural'

/** The counts of the comments section in the page's language. */
export type CommentsMessages = Record<'comments' | 'likes' | 'loaded' | 'replies', PluralMessage>

/** Set by the island, read by the comments at any depth. */
export const [getCommentsMessages, setCommentsMessages] = createContext<CommentsMessages>()
