import { config } from '#/server/config'
import { INVIDIOUS_JSON, invidiousRoute } from '#/server/invidious/http'
import { UPSTREAM } from '#/server/invidious/upstream'

export const GET = invidiousRoute({ access: 'open' }, () =>
	Response.json(
		{
			version: '2.0',
			software: { name: 'invidious', version: UPSTREAM.version, branch: 'sousvide' },
			openRegistrations: config.sousvideRegistration === 'open',
		},
		INVIDIOUS_JSON,
	),
)

export { invidiousOptions as OPTIONS } from '#/server/invidious/http'
