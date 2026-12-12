/*
 * Opens SOUSVIDE_DATABASE_PATH with the app's own database module (`src/server/db/index.ts`), which
 * migrates it from SOUSVIDE_MIGRATIONS_PATH with drizzle unless SOUSVIDE_ENGINE_OWNS names
 * `migrations`, then closes it the way the app does at shutdown. `engine/tests/sqlite.rs` runs it to
 * compare drizzle's result with the engine's migrator:
 *
 *   SOUSVIDE_DATABASE_PATH=/tmp/x.db SOUSVIDE_MIGRATIONS_PATH=packages/app/src/db/migrations \
 *     bun engine/tests/fixtures/migrate-ts.ts
 */
import { closeDb } from '#/server/db'

closeDb()
