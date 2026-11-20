import { env } from 'bun'

import { request, type FullConfig } from '@playwright/test'

import { credentialsFactory } from './factories'

/**
 * The first account on an empty instance becomes the admin (AUTH-4). Register it here, so test users
 * are regular users and can, for example, delete their accounts (the last admin can't).
 */
export default async function seedAdmin(config: FullConfig): Promise<void> {
	const baseURL = config.projects[0]?.use.baseURL

	if (baseURL === undefined || baseURL === '') {
		throw new Error('baseURL is required')
	}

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
		throw new Error(`seeding the admin failed: ${response.status()} ${location}`)
	}

	await context.dispose()

	// Workers start after this hook and inherit the environment, so specs about admin-only pages can sign in.
	env.E2E_ADMIN_USERNAME = admin.username
	env.E2E_ADMIN_PASSWORD = admin.password
}
