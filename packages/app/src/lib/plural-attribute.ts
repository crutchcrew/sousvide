import * as v from 'valibot'

import { exactText, type PluralMessage } from './plural'

const pluralMessageSchema = v.object({
	locale: v.string(),
	forms: v.record(v.picklist(['zero', 'one', 'two', 'few', 'many', 'other']), v.string()),
})

/** A count message that a script reads from a `data-` attribute, as JSON. */
export function readPluralMessage(json: string | undefined): PluralMessage {
	return v.parse(pluralMessageSchema, JSON.parse(json ?? ''))
}

/** The sentence for a count shown in full, from a message in a `data-` attribute. */
export function attributeText(json: string | undefined, count: number): string {
	return exactText(readPluralMessage(json), count)
}
