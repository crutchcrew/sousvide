/*
 * A second process writing the app's database while the engine writes it too, for the WAL test in
 * `engine/tests/sqlite.rs`: opens it with the PRAGMAs of `src/server/db/index.ts` and inserts
 * `count` rows into `writes`, alternating plain statements and transactions, as the app's code does.
 * Prints `ready` once it has its connection, waits for a line on stdin, then writes and prints `done`.
 *
 *   bun engine/tests/fixtures/sqlite-writer.ts <database> <count>
 */
import { argv, stdin, stdout, write } from 'bun'
import { Database } from 'bun:sqlite'

const path = argv.at(2)

const count = Number(argv.at(3))

if (path === undefined || !Number.isInteger(count)) {
	throw new Error('usage: sqlite-writer.ts <database> <count>')
}

const sqlite = new Database(path, { create: true })

sqlite.run('PRAGMA busy_timeout = 5000;')

sqlite.run('PRAGMA journal_mode = WAL;')

sqlite.run('PRAGMA synchronous = NORMAL;')

sqlite.run('PRAGMA foreign_keys = ON;')

const insert = sqlite.prepare("INSERT INTO writes (writer, n) VALUES ('bun', ?)")

const pair = sqlite.transaction((n: number) => {
	insert.run(n)
	insert.run(n + 1)
})

await write(stdout, 'ready\n')

await stdin.stream().getReader().read()

for (let n = 0; n < count; n += 3) {
	insert.run(n)
	pair(n + 1)
}

sqlite.close()

await write(stdout, 'done\n')
