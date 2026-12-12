import type { APIRoute } from 'astro'
import { eq } from 'drizzle-orm'

import { forgetRecommendationPool, forgetSubscriptionPool } from '#/features/feed/server/feed'
import type { ImportProgress } from '#/lib/imports'
import { db } from '#/server/db'
import { usersTable } from '#/server/db/schema/users'
import { engineInvalidate } from '#/server/engine-calls'
import { route } from '#/server/http'
import { toUser } from '#/server/user'

import { warmAfterImport } from '../imports/_warm'

/** `warmAfterImport` for an import the engine saved: the user by id, as `resumeWarmups` finds it. */
async function warmImported(
	userId: string,
	onProgress: (progress: ImportProgress) => void,
): Promise<void> {
	const row = db.select().from(usersTable).where(eq(usersTable.id, userId)).get()

	if (row) {
		await warmAfterImport(toUser(row), onProgress)
	}
}

export const POST: APIRoute = route.public(async ({ request }) => {
	const response = await engineInvalidate(request, {
		forgetRecommendationPool,
		forgetSubscriptionPool,
		warmAfterImport: warmImported,
	})

	return response
})
