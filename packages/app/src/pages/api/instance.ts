import type { APIRoute } from 'astro'

import { json, route } from '../../server/http'
import { instanceDocument } from '../../server/instance'

/**
 * `GET /api/instance`: the access mode, registration state (with `firstAccount` on a
 * fresh instance) and enabled features. Open on a private
 * instance (server/policy.ts) so the app can pick its sign-in screen before it holds a token.
 */
export const GET: APIRoute = route.public(() => json(instanceDocument()), { noStore: true })
