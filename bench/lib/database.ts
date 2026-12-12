/*
 * The seeded database. `packages/app/perf/seed.ts` builds a template once (1,000 onboarded users,
 * 2,000 channels, 40,000 videos, 300,000 subscriptions, 100,000 history rows); each stack start
 * copies it, so both stacks begin from identical bytes.
 */
import { $, CryptoHasher, file, Glob, spawn, write } from 'bun'
import { Database } from 'bun:sqlite'
import { join } from 'node:path'

import { APP_DIR, DATA_DIR } from './env'
import { log } from './log'

const TEMPLATE_DIR = join(DATA_DIR, 'template')

const TEMPLATE = join(TEMPLATE_DIR, 'sousvide.db')

/** Changes when the seed script or the set of migrations changes. */
async function templateKey(): Promise<string> {
	const hasher = new CryptoHasher('sha256')
	hasher.update(await file(join(APP_DIR, 'perf/seed.ts')).text())

	const migrations = await Array.fromAsync(
		new Glob('*/migration.sql').scan({ cwd: join(APP_DIR, 'src/db/migrations') }),
	)

	hasher.update(migrations.toSorted().join('\n'))

	return hasher.digest('hex')
}

async function ensureTemplate(): Promise<void> {
	const key = await templateKey()
	const keyFile = file(join(TEMPLATE_DIR, 'key'))

	if (
		(await file(TEMPLATE).exists()) &&
		(await keyFile.exists()) &&
		(await keyFile.text()) === key
	) {
		return
	}

	await $`rm -rf ${TEMPLATE_DIR} && mkdir -p ${TEMPLATE_DIR}`
	log('[bench] seeding the template database (once per seed or migration change)…')

	const seed = spawn(['bun', 'perf/seed.ts', TEMPLATE], {
		cwd: APP_DIR,
		stdout: 'inherit',
		stderr: 'inherit',
	})

	if ((await seed.exited) !== 0) {
		throw new Error('perf/seed.ts failed')
	}

	await write(keyFile, key)
}

/** A fresh data directory holding a copy of the seeded database. */
export async function prepareDataDir(name: string): Promise<string> {
	await ensureTemplate()
	const dir = join(DATA_DIR, 'runs', name)
	await $`rm -rf ${dir} && mkdir -p ${dir}`
	await $`cp ${TEMPLATE} ${join(dir, 'sousvide.db')}`

	return dir
}

const DAY_MS = 86_400_000

/**
 * Adds channels nobody subscribes to, idle for 40 days, each with unreferenced videos: what
 * `cache-prune` deletes, as in audit 22. A run removes them, so each measured run adds its own.
 * Written from this process while the server runs; SQLite's WAL and busy timeout make that safe.
 */
export function addIdleChannels(
	databasePath: string,
	{ tag, channels, videos }: { tag: string; channels: number; videos: number },
): void {
	const database = new Database(databasePath)

	try {
		database.run('PRAGMA busy_timeout = 5000')

		const idle = Date.now() - 40 * DAY_MS

		const channel = database.prepare(
			'INSERT INTO channels (id, title, handle, hasStreams, refreshedAt, createdAt) VALUES (?, ?, ?, 0, ?, ?)',
		)

		const video = database.prepare(
			'INSERT INTO videos (id, channelId, title, duration, views, publishedAt, updatedAt) VALUES (?, ?, ?, 600, 1000, ?, ?)',
		)

		database.transaction(() => {
			for (let c = 0; c < channels; c += 1) {
				const id = `UCidle${tag}${String(c).padStart(4, '0')}`.padEnd(24, 'x').slice(0, 24)
				channel.run(id, `Idle channel ${tag}/${c}`, `idle-${tag}-${c}`, idle, idle)

				for (let v = 0; v < videos; v += 1) {
					const videoId = `i${tag}${String(c * videos + v).padStart(6, '0')}`.padEnd(11, 'x')
					video.run(videoId, id, `Idle video ${v}`, idle - v * 60_000, idle)
				}
			}
		})()
	} finally {
		database.close()
	}
}
