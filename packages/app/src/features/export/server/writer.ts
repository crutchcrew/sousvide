import type { ImportSection } from '#/lib/imports'

export interface ExportRequest {
	userId: string
	/** What to include: at least one kind of data, and only kinds the format holds. */
	sections: ReadonlySet<ImportSection>
	now: Date
}

export interface ExportFile {
	/** Usually `streamParts(…)`. */
	stream: ReadableStream<Uint8Array>
	/** Plain ASCII without quotes: it goes into a header as it is. */
	fileName: string
	contentType: string
}

/** Writes a library in one format. */
export type ExportWriter = (request: ExportRequest) => ExportFile

/** The date in a file name, in UTC. */
export function fileDate(now: Date): string {
	return now.toISOString().slice(0, 10)
}
