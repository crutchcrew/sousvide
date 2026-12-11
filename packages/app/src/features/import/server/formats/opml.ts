import { XMLParser } from 'fast-xml-parser'
import { SyntaxValidator } from 'fast-xml-validator'

import type { JsonValue } from '#/lib/json'

import { TakeoutFormatError } from '../takeout'
import { emptyExport, jsonObject, record, text, urlId, type ParsedExport } from './common'

export function parseOpml(xml: string): ParsedExport {
	const root = parseDocument(xml)

	if (!Object.hasOwn(root, 'opml')) {
		throw new TakeoutFormatError('Expected an OPML document')
	}

	const result = emptyExport('OPML')
	const pending: (JsonValue | undefined)[] = [record(root.opml).body]

	while (pending.length > 0) {
		const row = record(pending.pop())

		if (Object.hasOwn(row, '@_xmlUrl')) {
			const id = urlId(row['@_xmlUrl'], 'channel')

			if (id === null) {
				result.subscriptions.skipped += 1
			} else {
				result.subscriptions.items.push({
					channelId: id,
					title: text(row['@_title']) || text(row['@_text']) || id,
				})
			}
		}

		if (Array.isArray(row.outline)) {
			pending.push(...row.outline.toReversed())
		} else if (row.outline !== undefined) {
			pending.push(row.outline)
		}
	}

	return result
}

function parseDocument(xml: string): ReturnType<typeof record> {
	try {
		SyntaxValidator.validate(xml)

		if (/<!DOCTYPE|<!ENTITY/iu.test(xml)) {
			throw new TakeoutFormatError('Invalid OPML export')
		}

		const parser = new XMLParser({
			ignoreAttributes: false,
			processEntities: true,
			parseAttributeValue: false,
		})

		const parsed: unknown = parser.parse(xml)

		return jsonObject.allows(parsed) ? record(parsed) : {}
	} catch {
		throw new TakeoutFormatError('Invalid OPML export')
	}
}
