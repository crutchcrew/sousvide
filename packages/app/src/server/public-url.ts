import { config } from './config'

/** Absolute links use the public origin when the request arrives through a reverse proxy. */
export function publicUrl(
	path: string,
	requestUrl: URL,
	publicOrigin: string | null | undefined = config.publicOrigin,
): string {
	return new URL(path, publicOrigin ?? requestUrl).href
}
