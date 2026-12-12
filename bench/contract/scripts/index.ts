/* Every area's differential script. Append one per area. */
import type { Script } from '../lib/script'
import { script as account } from './account'
import { inviteScript } from './account/invite'
import { script as hidden } from './hidden'
import { script as imports } from './imports'
import { script as invidiousAuth } from './invidious-auth/index'
import { script as library } from './library/index'
import { script as subscriptions } from './subscriptions'

export const SCRIPTS: readonly Script[] = [
	hidden,
	subscriptions,
	library,
	account,
	imports,
	invidiousAuth,
	inviteScript,
]
