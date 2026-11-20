/** Astro generates the document CSP after frontmatter; protect the final response in middleware. */
export function secureConsentResponse(response: Response, pathname: string): void {
	if (pathname !== '/authorize_token' && pathname !== '/authorize_token/') {
		return
	}

	const directives = (response.headers.get('Content-Security-Policy') ?? '')
		.split(';')
		.map((directive) => directive.trim())
		.filter((directive) => directive !== '' && !/^frame-ancestors(?:\s|$)/iu.test(directive))

	directives.push("frame-ancestors 'none'")
	response.headers.set('Content-Security-Policy', directives.join('; '))
	response.headers.set('Cache-Control', 'no-store')
	response.headers.set('X-Frame-Options', 'DENY')
}
