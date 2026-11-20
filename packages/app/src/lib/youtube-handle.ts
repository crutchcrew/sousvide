const handlePattern = /\/@(?<handle>[^/?#]+)/u

/**
 * The channel handle without the `@` from a `/@handle` link, null for any other link. YouTube
 * percent-encodes non-ASCII handles ("/@%C5%9Eafak"); a malformed escape keeps the raw text.
 */
export function handleFromUrl(url: string | undefined): string | null {
	const handle = url === undefined ? undefined : handlePattern.exec(url)?.groups?.handle

	if (handle === undefined) {
		return null
	}

	try {
		return decodeURIComponent(handle)
	} catch {
		return handle
	}
}
