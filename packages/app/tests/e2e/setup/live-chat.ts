import { serve, spawn } from 'bun'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execPath } from 'node:process'

/** What `live-chat-youtube.ts` answers for. */
export const LIVE_VIDEO = 'chatLiveVdA'

export const PAST_VIDEO = 'chatPastVdA'

export const PLAIN_VIDEO = 'chatNoneVdA'

/** A regular video whose title would end a script element. */
export const MARKUP_VIDEO = 'chatMarkVdA'

/** Starts the built app with a database of its own and the made-up YouTube of `live-chat-youtube.ts`. */
export async function startChatInstance(): Promise<{
	baseURL: string
	stop: () => Promise<void>
}> {
	const reservation = serve({ hostname: '127.0.0.1', port: 0, fetch: () => new Response() })
	const { port } = reservation

	await reservation.stop()

	const dir = await mkdtemp(join(tmpdir(), 'sousvide-live-chat-'))

	const server = spawn(
		[execPath, '--preload', './tests/e2e/setup/live-chat-youtube.ts', './src/start.ts'],
		{
			env: {
				SOUSVIDE_HOST: '127.0.0.1',
				SOUSVIDE_PORT: `${port}`,
				SOUSVIDE_DATABASE_PATH: join(dir, 'test.db'),
				SOUSVIDE_ACCESS: 'public',
				SOUSVIDE_ENABLE_AISLIST: 'off',
			},
			stdout: 'ignore',
			// Every lookup it is refused is logged as an error.
			stderr: 'ignore',
		},
	)

	return {
		baseURL: `http://127.0.0.1:${port}`,
		stop: async () => {
			server.kill('SIGKILL')
			await server.exited
			await rm(dir, { recursive: true, force: true })
		},
	}
}
