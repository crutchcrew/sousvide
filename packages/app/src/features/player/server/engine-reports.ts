import { engine, engineOwns, type EngineTrust } from '#/server/engine'
import { readBodyLimited } from '#/server/limits'

import { reportIgnoredToken } from './po-token'

/** A PO token is a few hundred bytes; its base64url text stays far below this. */
const MAX_REPORT_BYTES = 4096

export interface ReportOptions {
	trust?: Pick<EngineTrust, 'isEngineProbe'>
	/** Whether the engine serves the proxy (`engineOwns('proxy')`). */
	owned?: boolean
	report?: (token: Uint8Array) => void
}

function notFound(): Response {
	return new Response(null, { status: 404 })
}

/**
 * `POST /api/engine/po-token-ignored`: the engine relays SABR responses itself with the `proxy`
 * feature, so when one shows YouTube ignored a PO token it reports the token here (base64url in the
 * body), where the minter that issued it lives. Only the engine's own requests count: it strips
 * `x-sousvide-probe` from every request it forwards, so a client can't send one through it.
 */
export async function poTokenIgnored(
	request: Request,
	{ trust = engine, owned = engineOwns('proxy'), report = reportIgnoredToken }: ReportOptions = {},
): Promise<Response> {
	if (!owned || !trust.isEngineProbe(request)) {
		return notFound()
	}

	const body = await readBodyLimited(request, MAX_REPORT_BYTES)
	const text = new TextDecoder().decode(body).trim()
	let token: Uint8Array

	try {
		token = Uint8Array.fromBase64(text, { alphabet: 'base64url' })
	} catch {
		return new Response(null, { status: 400 })
	}

	report(token)

	return new Response(null, { status: 204 })
}
