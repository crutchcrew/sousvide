// Instance administration against SOUSVIDE_DATABASE_PATH: `bun run admin -- <command>`.
import { argv } from 'bun'
import { exit } from 'node:process'

import { invariant } from '@crutchcrew/invariant'
import { eq } from 'drizzle-orm'

import { config } from '#/server/config'
import { engineSchemaProblem } from '#/server/db/migration-state'
import { usersTable } from '#/server/db/schema/users'
import { engineOwns } from '#/server/engine'

const USAGE = `Usage: bun run admin -- <command>

  create-invite [--link]     print a single-use six-letter invite code (valid 72 hours, at most 20
                             active at once); --link prints the sign-up link instead (needs SOUSVIDE_PUBLIC_ORIGIN)
  promote <username>         make the user an admin
  reset-password <username>  set a random temporary password, sign the user out everywhere and
                             revoke their API tokens`

function print(message: string): void {
	invariant.log(message)
}

function fail(message: string): never {
	invariant.error(message)
	exit(1)
}

/*
 * In the image the engine owns the database's migrations (`SOUSVIDE_ENGINE_OWNS`, which the
 * `sousvide-admin` wrapper reads from `sousvide-engine --owned-features`): it migrates the file when
 * the instance starts. This command runs beside it and must not migrate the live database itself, so
 * it only checks that the schema is this version's and refuses otherwise. Without the engine, opening
 * the database module migrates it, as it always did.
 */
if (engineOwns('migrations')) {
	const problem = engineSchemaProblem(config.databasePath, config.migrationsPath)

	if (problem !== null) {
		fail(problem)
	}
}

// Loaded after the check: opening the database module creates the file, and migrates it without the engine
const { db } = await import('#/server/db')

const { createInvite, InviteLimitError, InviteSecretsError } = await import('#/server/invites')

function findUser(username: string | undefined) {
	if (username === undefined || username === '') {
		fail(USAGE)
	}

	const user = db
		.select()
		.from(usersTable)
		.where(eq(usersTable.username, username.trim().toLowerCase()))
		.get()

	if (user === undefined) {
		fail(`No user named "${username}".`)
	}

	return user
}

/** A new invite code, or the reason there can't be one. */
async function newInviteCode(): Promise<string> {
	try {
		return await createInvite(null)
	} catch (error) {
		if (error instanceof InviteSecretsError || error instanceof InviteLimitError) {
			return fail(error.message)
		}

		throw error
	}
}

const [command, argument = ''] = argv.slice(2)

switch (command) {
	case 'create-invite': {
		const asLink = argument === '--link'

		if (argument !== '' && !asLink) {
			fail(USAGE)
		}

		if (asLink && config.publicOrigin === undefined) {
			fail('--link needs SOUSVIDE_PUBLIC_ORIGIN, the address people open to reach this instance.')
		}

		// Never generates a secret: a code hashed with a key the server doesn't use would never be accepted.
		const code = await newInviteCode()

		// The code is a secret in the link too, so it goes to the terminal only, not to any log.
		print(
			asLink && config.publicOrigin !== undefined
				? new URL(`/signup?invitation=${code}`, config.publicOrigin).href
				: code,
		)
		break
	}

	case 'promote': {
		const user = findUser(argument)
		db.update(usersTable).set({ role: 'admin' }).where(eq(usersTable.id, user.id)).run()
		print(`${user.username} is now an admin. A running server notices within 5 minutes.`)
		break
	}

	case 'reset-password': {
		const user = findUser(argument)

		// Loaded here only: importing the reset loads the token secrets, which create-invite and promote don't need.
		const { resetPassword } = await import('#/server/auth/password-reset')
		const temporaryPassword = await resetPassword(user.id)
		print(`Temporary password for ${user.username}: ${temporaryPassword}`)
		print(
			'Sessions and API tokens are revoked. A running server still accepts an access token it already issued and a TV sign-in the user approved for up to 10 minutes, and a cached API token or password for up to 5; restart it to end them at once.',
		)
		break
	}

	default: {
		fail(USAGE)
	}
}
