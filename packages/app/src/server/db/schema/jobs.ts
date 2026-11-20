import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core'

export const jobLeasesTable = sqliteTable('job_leases', {
	name: text().primaryKey(),
	owner: text().notNull(),
	expiresAt: integer('expires_at').notNull(),
})
