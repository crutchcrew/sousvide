/*
 * Fills the image's `node_modules` (see the Dockerfile) with what the built app imports:
 * `bun scripts/copy-runtime-packages.ts <install> <target>`, both of them repository roots.
 */

import { argv } from 'bun'

import { copyRuntimePackages } from '#/server/runtime-packages'

const [install, target] = argv.slice(2)

await copyRuntimePackages(new URL('../', import.meta.url).pathname, install, target)
