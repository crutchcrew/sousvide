/* Every area's differential script. Append one per area. */
import type { Script } from '../lib/script'
import { script as hidden } from './hidden'
import { script as imports } from './imports'

export const SCRIPTS: readonly Script[] = [hidden, imports]
