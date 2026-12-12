/* Every area's differential script. Append one per area. */
import type { Script } from '../lib/script'
import { script as account } from './account'
import { script as hidden } from './hidden'

export const SCRIPTS: readonly Script[] = [hidden, account]
