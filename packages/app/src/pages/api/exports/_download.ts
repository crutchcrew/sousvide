import { strFromU8, unzipSync } from 'fflate'

import type { ExportFormatId } from '#/lib/exports'
import type { User } from '#/server/user'
import { apiContextStub } from '#tests/setup/astro'

import { GET as handler } from './[format]'

export async function download(user: User, format: ExportFormatId, query = ''): Promise<Response> {
	const request = new Request(`http://localhost/api/exports/${format}${query}`)
	const response = await handler(apiContextStub(request, { params: { format }, locals: { user } }))

	return response
}

/** The files of an export that is a ZIP, as text by path. */
export async function downloadFiles(
	...[user, format, query]: Parameters<typeof download>
): Promise<Partial<Record<string, string>>> {
	const response = await download(user, format, query)
	const files = unzipSync(await response.bytes())

	return Object.fromEntries(Object.entries(files).map(([name, file]) => [name, strFromU8(file)]))
}
