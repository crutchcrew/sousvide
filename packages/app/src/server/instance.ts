import { version } from '../../package.json'
import { registrationState } from './auth'
import { config } from './config'

type InstanceSettings = Pick<
	typeof config,
	| 'aislist'
	| 'invidiousApi'
	| 'publicDocs'
	| 'sousvideAccess'
	| 'sponsorblockUrl'
	| 'dearrowUrl'
	| 'youtubeDislikesEnabled'
>

interface InstanceDocument {
	/** The server's package version, the one `GET /healthz` prints. */
	version: string
	access: InstanceSettings['sousvideAccess']
	registration: 'open' | 'invite' | 'closed'
	/** True on a fresh instance: the next account registers whatever the mode and becomes the admin. */
	firstAccount: boolean
	features: Record<
		'sponsorblock' | 'dearrow' | 'dislikes' | 'aislist' | 'invidiousApi' | 'docs',
		boolean
	>
}

/**
 * What a native client reads before it signs in: the access mode, whether it may register, and
 * the optional features this instance has switched on. A fresh instance reports registration
 * `open` with `firstAccount`, because its first account opens regardless of mode.
 * It also reports the server's version, so a client can tell which API it talks to.
 */
export function instanceDocument(
	settings: InstanceSettings = config,
	state: ReturnType<typeof registrationState> = registrationState(),
	appVersion: string = version,
): InstanceDocument {
	return {
		version: appVersion,
		access: settings.sousvideAccess,
		registration: state === 'first' ? 'open' : state,
		firstAccount: state === 'first',
		features: {
			sponsorblock: settings.sponsorblockUrl !== '',
			dearrow: settings.dearrowUrl !== '',
			dislikes: settings.youtubeDislikesEnabled,
			aislist: settings.aislist,
			invidiousApi: settings.invidiousApi,
			docs: settings.publicDocs,
		},
	}
}
