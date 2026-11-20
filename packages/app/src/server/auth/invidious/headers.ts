export function sidCookie(request: Request): string | null {
	return (
		/(?:^|;)\s*SID=(?<sid>[^;]*)/u.exec(request.headers.get('Cookie') ?? '')?.groups?.sid ?? null
	)
}

export function parseBasic(header: string | null): { username: string; password: string } | null {
	if (header === null || header.length > 2048) {
		return null
	}

	const encoded = /^Basic\s+(?<encoded>[A-Za-z0-9+/]+={0,2})$/iu.exec(header)?.groups?.encoded

	if (encoded === undefined) {
		return null
	}

	try {
		const decoded = new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.fromBase64(encoded))
		const colon = decoded.indexOf(':')

		if (colon === -1) {
			return null
		}

		const username = decoded.slice(0, colon).trim().toLowerCase().slice(0, 64)
		const password = decoded.slice(colon + 1)

		return new TextEncoder().encode(password).length <= 1024 ? { username, password } : null
	} catch {
		return null
	}
}
