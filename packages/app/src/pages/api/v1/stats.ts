import { config } from '#/server/config'
import { invidiousJson, invidiousRoute } from '#/server/invidious/http'
import { UPSTREAM } from '#/server/invidious/upstream'

export const GET = invidiousRoute({ access: 'open' }, () =>
	invidiousJson({
		version: '2.0',
		software: { name: 'invidious', version: UPSTREAM.version, branch: 'sousvide' },
		openRegistrations: config.sousvideRegistration === 'open',
	}),
)

export { invidiousOptions as OPTIONS } from '#/server/invidious/http'
