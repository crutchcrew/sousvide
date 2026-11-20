import { afterEach, beforeEach, describe, expect, it, spyOn } from 'bun:test'

import { TICKET_HEADER } from '#/lib/ticket'
import { tickets } from '#/server/auth/token-service'
import * as image from '#/server/image'
import * as policy from '#/server/policy'
import * as documents from '#/server/video-document'
import { parseVideoDocument } from '#/server/video-document'
import { userFactory } from '#tests/factories/user'
import { documentPlayerFactory } from '#tests/factories/video-document'
import { apiContextStub } from '#tests/setup/astro'

import { storyboardSheet } from './aux-routes'

const VIDEO = 'DLOQOUWmRpI'

const OTHER_VIDEO = 'aaaaaaaaaaa'

/** A 48, 160 and 640 px level around the 320 px one a player should get (4 sheets of 5 x 5 frames). */
const STORYBOARD_SPEC =
	'https://i.ytimg.com/sb/DLOQOUWmRpI/storyboard3_L$L/$N.jpg?sqp=abc|48#27#100#10#10#0#default#rs$a|160#90#100#10#10#10000#M$M#sig160|320#180#100#5#5#10000#M$M#sig320|640#360#100#3#3#10000#M$M#sig640'

const storyboardDocument = parseVideoDocument(
	documentPlayerFactory.build({
		storyboards: { playerStoryboardSpecRenderer: { spec: STORYBOARD_SPEC } },
	}),
	{},
	null,
)

let addressCount = 0

/** A client address no other test has used, so the proxy bucket starts full. */
function freshAddress(): string {
	addressCount += 1

	return `10.${Math.floor(addressCount / 250)}.${addressCount % 250}.77`
}

interface Who {
	address: string
	ticket?: string
	user?: ReturnType<typeof userFactory.build>
}

async function call(handler: typeof storyboardSheet, who: Who, path: string): Promise<Response> {
	const parts = path.split('/')
	const params = { id: parts[2] ?? '', sheet: parts[4] ?? '' }

	const headers = new Headers()

	if (who.ticket !== undefined) {
		headers.set(TICKET_HEADER, who.ticket)
	}

	const request = new Request(`http://localhost${path}`, { headers })

	const response = await handler(
		apiContextStub(request, {
			params,
			locals: { user: who.user ?? null },
			clientAddress: who.address,
		}),
	)

	return response
}

async function getSheet(who: Who, sheet: string, videoId = VIDEO): Promise<number> {
	const response = await call(storyboardSheet, who, `/player/${videoId}/storyboard/${sheet}`)

	return response.status
}

function mode(kind: 'public' | 'private'): void {
	spyOn(policy, 'isPublicMode').mockReturnValue(kind === 'public')
	spyOn(policy, 'needsSignIn').mockImplementation((user) => kind === 'private' && !user)
}

describe('GET /player/<id>/storyboard/<sheet>', () => {
	beforeEach(() => {
		spyOn(documents, 'getVideoDocument').mockResolvedValue(storyboardDocument)
		spyOn(image, 'proxyImage').mockResolvedValue(new Response('sheet'))
	})

	afterEach(() => {
		spyOn(documents, 'getVideoDocument').mockRestore()
		spyOn(image, 'proxyImage').mockRestore()
		spyOn(policy, 'isPublicMode').mockRestore()
		spyOn(policy, 'needsSignIn').mockRestore()
	})

	describe('in public mode', () => {
		beforeEach(() => {
			mode('public')
		})

		it('requires a ticket for anonymous viewers in public mode', async () => {
			const address = freshAddress()
			const otherTicket = tickets.signTicket(OTHER_VIDEO, address)

			expect(await getSheet({ address }, '0')).toBe(401)
			expect(await getSheet({ address, ticket: otherTicket }, '0')).toBe(401)
			expect(image.proxyImage).not.toHaveBeenCalled()
		})

		it("fetches the video's own sheet, built from its spec, for a valid ticket", async () => {
			const address = freshAddress()
			const ticket = tickets.signTicket(VIDEO, address)

			expect(await getSheet({ address, ticket }, '3')).toBe(200)
			expect(image.proxyImage).toHaveBeenCalledWith(
				new URL('https://i.ytimg.com/sb/DLOQOUWmRpI/storyboard3_L2/M3.jpg?sqp=abc&sigh=sig320'),
			)
		})

		it('rejects a sheet index outside the spec with 400', async () => {
			const address = freshAddress()
			const who = { address, ticket: tickets.signTicket(VIDEO, address) }

			expect(await getSheet(who, '4')).toBe(400)
			expect(await getSheet(who, '99999')).toBe(400)
			expect(image.proxyImage).not.toHaveBeenCalled()
		})

		it('rejects a sheet that is not a plain integer with 400', async () => {
			const address = freshAddress()
			const who = { address, ticket: tickets.signTicket(VIDEO, address) }

			const statuses = await Promise.all(
				['-1', '1.5', 'abc', '0x1', '..%2F1', '1e1'].map(async (sheet) => {
					const status = await getSheet(who, sheet)

					return status
				}),
			)

			expect(statuses).toEqual([400, 400, 400, 400, 400, 400])
			expect(image.proxyImage).not.toHaveBeenCalled()
		})
	})

	describe('in private mode', () => {
		beforeEach(() => {
			mode('private')
		})

		it('answers 401 to an anonymous request and serves a signed-in user without a ticket', async () => {
			const aliceUser = userFactory.build()

			expect(await getSheet({ address: freshAddress() }, '0')).toBe(401)
			expect(await getSheet({ address: freshAddress(), user: aliceUser }, '0')).toBe(200)
		})
	})
})
