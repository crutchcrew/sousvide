/*
 * Starts the mock and one stack on the harness's ports and keeps them up until Ctrl-C, for trying
 * routes by hand: `bun bench/lib/serve.ts [ts|engine]`. Prints a signed-in cookie.
 */
import { argv } from 'bun'
import { once } from 'node:events'
import process from 'node:process'

import { MEDIA_BYTES } from './case'
import { prepareDataDir } from './database'
import { BASE_URL } from './env'
import { log } from './log'
import { isStackName, preflight, signIn, startMock, startStack } from './stack'

async function main(): Promise<void> {
	const [requested = 'ts'] = argv.slice(2)
	const stack = isStackName(requested) ? requested : 'ts'
	await preflight(stack)

	const dataDir = await prepareDataDir(`serve-${stack}`)
	const mock = await startMock(dataDir, MEDIA_BYTES)
	const server = await startStack(stack, dataDir)
	const cookie = await signIn()

	log(`${stack} stack on ${BASE_URL}; data and logs in ${dataDir}`)
	log(`cookie: ${cookie}`)

	await Promise.race([once(process, 'SIGINT'), once(process, 'SIGTERM')])
	await server.stop()
	await mock.stop()
}

await main()
