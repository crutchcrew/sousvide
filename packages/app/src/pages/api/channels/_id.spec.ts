import { afterEach, describe, expect, it, mock, spyOn } from 'bun:test'

import * as nativeChannels from '#/features/channel/server/channel.native'
import * as documents from '#/features/channel/server/document'
import * as resolver from '#/features/channel/server/resolve'
import { apiContextStub } from '#tests/setup/astro'

import { GET as channel } from './[id]'

const blender = 'UCSMOQeBJ2RAnuFungnQOxLg'

async function call(id: string) {
	const request = new Request(`https://video.example/api/channels/${id}`)

	const response = await channel(
		apiContextStub(request, { params: { id }, locals: { user: null } }),
	)

	return { status: response.status, body: await response.json() }
}

describe('GET /api/channels/:id', () => {
	afterEach(() => {
		mock.restore()
	})

	it('opens a channel by its handle, with the "@" sent as is or encoded', async () => {
		const resolve = spyOn(resolver, 'resolveHandle')
			.mockResolvedValueOnce(blender)
			.mockResolvedValueOnce(blender)
			.mockResolvedValueOnce(null)

		// oxlint-disable-next-line typescript/no-unsafe-assignment -- Partial document double: the route only forwards it.
		const document: documents.ChannelDocument = Object.assign(Object.create(null), { id: blender })
		const load = spyOn(documents, 'getChannelDocument').mockResolvedValue(document)

		// oxlint-disable-next-line typescript/no-unsafe-assignment -- Partial response double.
		const native: nativeChannels.NativeChannel = Object.assign(Object.create(null), { id: blender })
		spyOn(nativeChannels, 'nativeChannel').mockReturnValue(native)

		const plain = await call('@BlenderOfficial')
		const encoded = await call('%40BlenderOfficial')
		const unknown = await call('@nobody')
		const bare = await call('BlenderOfficial')

		expect([plain.status, encoded.status, unknown.status, bare.status]).toEqual([
			200, 200, 404, 400,
		])
		expect(plain.body).toMatchObject({ id: blender })
		expect(unknown.body).toEqual({
			error: { code: 'NOT_FOUND', message: 'This channel does not exist.' },
		})
		expect(bare.body).toEqual({
			error: { code: 'INVALID_CHANNEL_ID', message: 'Invalid channel id' },
		})
		expect(resolve.mock.calls).toEqual([['BlenderOfficial'], ['BlenderOfficial'], ['nobody']])
		expect(load.mock.calls).toEqual([[blender], [blender]])
	})
})
