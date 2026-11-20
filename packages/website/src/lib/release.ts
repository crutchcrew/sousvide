import { env } from 'bun'

import appPackage from '../../../app/package.json'
import { resolveVersion } from './version'

/** The version the docs describe: `SOUSVIDE_VERSION` (set by CI from the release tag) or the app's. */
export const releaseVersion = resolveVersion(env.SOUSVIDE_VERSION, appPackage.version)
