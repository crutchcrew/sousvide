import { env } from 'bun'

import { request, type FullConfig } from '@playwright/test'

import { credentialsFactory } from './factories'

/** Registers the first account of the instance at `baseURL`, which becomes its admin (AUTH-4). */
async function registerFirstAccount(
	baseURL: string,
): Promise<{ username: string; password: string }> {
	const context = await request.newContext({ baseURL })
	const admin = credentialsFactory.build()

	const response = await context.post('/signup', {
		form: { intent: 'register', username: admin.username, password: admin.password },
		headers: { origin: baseURL },
		maxRedirects: 0,
	})

	const location = response
		.headersArray()
		.find(({ name }) => name.toLowerCase() === 'location')?.value

	if (response.status() !== 303 || location?.includes('error=') === true) {
		throw new Error(`seeding the admin of ${baseURL} failed: ${response.status()} ${location}`)
	}

	await context.dispose()

	return admin
}

/**
 * Register the first account here, so test users are regular users and can, for example, delete their
 * accounts (the last admin can't). The private docs instance gets one too: registration is closed there,
 * and specs that need a signed-in user on a private instance sign in as it.
 */
export default async function seedAdmin(config: FullConfig): Promise<void> {
	const baseURL = config.projects[0]?.use.baseURL

	if (baseURL === undefined || baseURL === '') {
		throw new Error('baseURL is required')
	}

	const admin = await registerFirstAccount(baseURL)

	// Workers start after this hook and inherit the environment, so specs about admin-only pages can sign in.
	env.E2E_ADMIN_USERNAME = admin.username
	env.E2E_ADMIN_PASSWORD = admin.password

	if (env.E2E_DOCS_SERVER === 'on' && env.E2E_DOCS_URL !== undefined) {
		const docsAdmin = await registerFirstAccount(env.E2E_DOCS_URL)

		env.E2E_DOCS_ADMIN_USERNAME = docsAdmin.username
		env.E2E_DOCS_ADMIN_PASSWORD = docsAdmin.password
	}
}
