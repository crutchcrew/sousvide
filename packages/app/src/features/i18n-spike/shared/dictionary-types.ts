/*
 * The fallback's types. Keys can come from the English catalog, but its JSON values are plain
 * `string`s to TypeScript, so what each message takes has to be written down by hand.
 */
export interface MessageParams {
	spike_page_title: Record<string, never>
	spike_page_intro: { language: string }
	queue_heading: Record<string, never>
	queue_hint: Record<string, never>
	queue_owner: { name: string }
	queue_add: Record<string, never>
	queue_remove: Record<string, never>
	queue_count: { count: number; shown: string }
}

export type MessageKey = keyof MessageParams

/** One language's ICU messages, still unformatted. */
export type Dictionary = Record<MessageKey, string>
