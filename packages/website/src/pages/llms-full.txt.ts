import { buildLlmsFullTxt } from '#/llms'

import { docPages, toLlmsPage } from '../lib/docs'
import { llmsOptions } from '../lib/site'

export async function GET(): Promise<Response> {
	const pages = await docPages('en')

	return new Response(
		buildLlmsFullTxt(
			pages.map((page) => toLlmsPage(page)),
			llmsOptions,
		),
		{
			headers: { 'Content-Type': 'text/plain; charset=utf-8' },
		},
	)
}
