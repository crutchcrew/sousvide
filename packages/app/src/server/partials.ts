import { CryptoHasher } from 'bun'

import type { User } from './user'

/** Names who a page was rendered for without giving away the account: the same for all their pages. */
export function viewerKey(user: Pick<User, 'id'> | null): string {
	return user === null
		? 'guest'
		: new CryptoHasher('sha256').update(`viewer:${user.id}`).digest('hex').slice(0, 16)
}

/**
 * The URL a page fetches the next rows of its list from: the partial, for this viewer. A tab left
 * open while the browser signed in as someone else is refused (`listPartialDenial`), so one
 * account's rows are never added to another's page.
 */
export function listPartialUrl(partial: string, user: Pick<User, 'id'> | null): string {
	return `${partial}&viewer=${viewerKey(user)}`
}

/** The response for a request no page of a list makes, or null to answer it. */
export function listPartialDenial(url: URL, user: Pick<User, 'id'> | null): Response | null {
	if ((url.searchParams.get('cursor') ?? '') === '') {
		return new Response(null, { status: 400 })
	}

	return url.searchParams.get('viewer') === viewerKey(user)
		? null
		: new Response(null, { status: 409 })
}
