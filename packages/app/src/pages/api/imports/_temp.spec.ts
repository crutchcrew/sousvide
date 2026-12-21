import { afterEach, beforeEach, describe, expect, it, spyOn, type Mock } from 'bun:test'

import * as files from '#/features/import/server/file'
import { withUmask } from '#tests/helpers/temp'

import {
	ask,
	confirm,
	INVIDIOUS,
	leftoverUploads,
	newUser,
	pausedBody,
	uploadModes,
} from './_fixtures'
import { withUpload } from './_upload'
import * as warm from './_warm'

/** An upload while it exists: a directory only its owner can enter, with an owner-only file in it. */
const OWNER_ONLY = [{ '.': '700', 'upload.json': '600' }]

describe('the temporary copy of an upload', () => {
	let warming: Mock<typeof warm.warmAfterImport>

	beforeEach(() => {
		warming = spyOn(warm, 'warmAfterImport').mockResolvedValue()
	})

	afterEach(() => {
		warming.mockRestore()
	})

	for (const mask of [0o022, 0o077]) {
		describe(`under umask 0${mask.toString(8)}`, () => {
			it('is owner-only while a preview and an import write and read it, then removed', async () => {
				await withUmask(mask, async () => {
					const user = await newUser()
					const before = leftoverUploads()
					const writing: Record<string, string>[][] = []
					const reading: Record<string, string>[][] = []
					const { parseUpload } = files

					const parse = spyOn(files, 'parseUpload').mockImplementation(async (source, signal) => {
						reading.push(uploadModes(before))

						return parseUpload(source, signal)
					})

					function body(): ReadableStream<Uint8Array> {
						return pausedBody(INVIDIOUS.slice(0, 10), INVIDIOUS.slice(10), () => {
							writing.push(uploadModes(before))
						})
					}

					try {
						const previewed = await ask(body(), user)
						const imported = await confirm({ body: body(), user, types: 'subscriptions' })

						expect(previewed.status).toBe(200)
						expect(imported.status).toBe(200)
					} finally {
						parse.mockRestore()
					}

					expect(writing).toEqual([OWNER_ONLY, OWNER_ONLY])
					expect(reading).toEqual([OWNER_ONLY, OWNER_ONLY])
					expect(leftoverUploads()).toEqual(before)
				})
			})

			it('is removed when the client cancels while it is written', async () => {
				await withUmask(mask, async () => {
					const user = await newUser()
					const before = leftoverUploads()
					const controller = new AbortController()
					const writing: Record<string, string>[][] = []

					/* A client that goes away mid-upload: the request is aborted and its body fails. */
					const body = pausedBody(INVIDIOUS.slice(0, 10), INVIDIOUS.slice(10), () => {
						writing.push(uploadModes(before))
						controller.abort()

						throw new DOMException('The client went away', 'AbortError')
					})

					const response = await confirm({
						body,
						user,
						types: 'subscriptions',
						signal: controller.signal,
					})

					expect(response.status).toBe(499)
					expect(writing).toEqual([OWNER_ONLY])
					expect(leftoverUploads()).toEqual(before)
				})
			})

			it('is removed when the upload passes the size limit', async () => {
				await withUmask(mask, async () => {
					const user = await newUser()
					const before = leftoverUploads()
					const writing: Record<string, string>[][] = []

					const body = pausedBody('12345', '6789012345', () => {
						writing.push(uploadModes(before))
					})

					const response = await withUpload(
						{
							user,
							request: new Request('http://localhost/', { method: 'POST', body }),
							kind: 'auto',
							maxBytes: 10,
							reads: true,
						},
						async () => new Response(null, { status: 204 }),
					)

					expect(response.status).toBe(413)
					expect(writing).toEqual([OWNER_ONLY])
					expect(leftoverUploads()).toEqual(before)
				})
			})

			it('is removed when the file is not an export', async () => {
				await withUmask(mask, async () => {
					const user = await newUser()
					const before = leftoverUploads()
					const reading: Record<string, string>[][] = []
					const { parseUpload } = files

					const parse = spyOn(files, 'parseUpload').mockImplementation(async (source, signal) => {
						reading.push(uploadModes(before))

						return parseUpload(source, signal)
					})

					try {
						const previewed = await ask('not an export', user)

						expect(previewed.status).toBe(422)
					} finally {
						parse.mockRestore()
					}

					expect(reading).toEqual([OWNER_ONLY])
					expect(leftoverUploads()).toEqual(before)
				})
			})
		})
	}
})
