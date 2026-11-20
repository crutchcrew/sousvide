import { eq, sql } from 'drizzle-orm'

import { STEPS, type StepId, type StepOutcome } from '#/lib/welcome-steps'
import { userCache } from '#/server/auth/user-cache'
import { db } from '#/server/db'
import { usersTable, type OnboardingProgress } from '#/server/db/schema/users'
import type { LibraryDb } from '#/server/db/types'

/** The recorded outcomes of the user's welcome steps; none while nothing was recorded or the account is gone. */
export function getOnboardingProgress(
	userId: string,
	database: LibraryDb = db,
): OnboardingProgress {
	const row = database
		.select({ onboarding: usersTable.onboarding })
		.from(usersTable)
		.where(eq(usersTable.id, userId))
		.get()

	return { outcomes: { ...row?.onboarding?.outcomes } }
}

/**
 * Records what happened to a step, leaving the other steps' outcomes as they were. A single
 * statement merges into the stored JSON, so two requests recording different steps can't undo each
 * other the way a read followed by a write could.
 */
export function recordStepOutcome(
	userId: string,
	{ step, outcome }: { step: StepId; outcome: StepOutcome },
	database: LibraryDb = db,
): void {
	database
		.update(usersTable)
		.set({
			onboarding: sql`json_set(coalesce(${usersTable.onboarding}, '{"outcomes":{}}'), ${`$.outcomes.${step}`}, ${outcome})`,
		})
		.where(eq(usersTable.id, userId))
		.run()

	userCache.delete(userId)
}

/** The first step without an outcome, or the last step once every step has one. */
export function firstUnfinishedStep(progress: OnboardingProgress): StepId {
	const step = STEPS.find(({ id }) => progress.outcomes[id] === undefined)

	return step?.id ?? STEPS.at(-1)?.id ?? 'name'
}
