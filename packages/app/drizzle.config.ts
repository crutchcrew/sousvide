import { defineConfig } from 'drizzle-kit'

export default defineConfig({
	dialect: 'sqlite',
	schema: './src/server/db/schema',
	out: './src/db/migrations',
	// oxlint-disable-next-line eslint/no-undef
	dbCredentials: { url: process.env.SOUSVIDE_DATABASE_PATH ?? 'sousvide.db' },
})
