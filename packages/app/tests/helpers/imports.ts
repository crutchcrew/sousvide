import { and, asc, eq } from 'drizzle-orm'

import { db } from '#/server/db'
import { playlistsTable, playlistVideosTable, systemPlaylists } from '#/server/db/schema/library'
import { userRowFactory } from '#tests/factories/user'

export async function newUser(): Promise<string> {
	const user = await userRowFactory
		.transient({ db })
		.create({ id: crypto.randomUUID(), username: crypto.randomUUID() })

	db.insert(playlistsTable).values(systemPlaylists(user.id)).run()

	return user.id
}

export function playlistOrder(userId: string, title: string): string[] {
	return db
		.select({ videoId: playlistVideosTable.videoId })
		.from(playlistVideosTable)
		.innerJoin(playlistsTable, eq(playlistsTable.id, playlistVideosTable.playlistId))
		.where(and(eq(playlistsTable.userId, userId), eq(playlistsTable.title, title)))
		.orderBy(asc(playlistVideosTable.rank))
		.all()
		.map((row) => row.videoId)
}
