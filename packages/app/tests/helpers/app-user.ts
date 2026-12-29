import type { UserRow } from '#/server/auth'
import { type AppSession, openAppSession } from '#/server/auth/session'
import { db } from '#/server/db'
import { userRowFactory } from '#tests/factories/user'

export async function appUser(): Promise<{
	row: UserRow
	session: AppSession
	bearer: { Authorization: string }
}> {
	const id = crypto.randomUUID().replaceAll('-', '').slice(0, 16)
	const row = await userRowFactory.transient({ db }).create({ id, username: `user-${id}` })
	const session = await openAppSession(row.id, null, { client: 'ios' })

	return { row, session, bearer: { Authorization: `Bearer ${session.accessToken}` } }
}
