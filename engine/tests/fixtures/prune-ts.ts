/*
 * Runs the app's own `cache-prune` and then `feed-events-prune` on SOUSVIDE_DATABASE_PATH as of the
 * given time (milliseconds since the epoch), and prints what each deleted (and how long cache-prune
 * took) as one JSON line.
 * `engine/tests/jobs.rs` runs it on one copy of a seeded database and the engine's ports on another,
 * then compares every table:
 *
 *   SOUSVIDE_DATABASE_PATH=/tmp/x.db SOUSVIDE_ENGINE_OWNS=migrations \
 *     bun engine/tests/fixtures/prune-ts.ts 1800000000000
 */
import { argv, stdout, write } from 'bun'

import { pruneFeedEvents } from '#/features/feed/server/prune-events'
import { pruneCache } from '#/features/library/server/prune-cache'
import { closeDb, db } from '#/server/db'

const now = new Date(Number(argv.at(2)))

const started = performance.now()

const cache = await pruneCache({ db, now })

/* How long the app's job took (`engine/examples/prune_latency.rs` reports it). */
const cacheMs = performance.now() - started

const feedEvents = pruneFeedEvents({ db, now })

closeDb()

await write(stdout, `${JSON.stringify({ cache, feedEvents, cacheMs })}\n`)
