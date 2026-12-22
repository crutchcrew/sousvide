// oxlint-disable-next-line typescript/triple-slash-reference
/// <reference path="../.astro/types.d.ts" />
/// <reference types="bun" />
/// <reference types="vite/client" />

import type { User } from './server/user'

declare global {
	namespace App {
		interface Locals {
			user: User | null
			apiToken: { id: string; scopes: string[] } | null
			/** The access token's session id; null when anonymous. */
			sessionId: string | null
			/** How the user authenticated: the app's bearer token or the browser's cookies; null when anonymous. */
			credential: 'bearer' | 'cookie' | null
			/** The interface language, once the middleware resolved it; pages read `getLocale()` instead. */
			locale?: string
		}
	}
}
