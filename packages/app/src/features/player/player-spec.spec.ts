import { describe, expect, it } from 'bun:test'

import { DEFAULT_PREFERENCES } from '#/server/db/schema/users'
import { userFactory } from '#tests/factories/user'

import { playerSpecFromDocument, playerSpecJson, watchPlayerSpec } from './player-spec'
import { setupWatchDocumentTests } from './server/watch-document-test-harness'

describe('player spec', () => {
	const { loaded } = setupWatchDocumentTests()

	it.each([
		[
			'the defaults',
			{},
			{ recordHistory: true, savePosition: true, resumePosition: 12, playbackDiagnostics: false },
		],
		[
			'history off',
			{ watchHistory: false },
			{
				recordHistory: false,
				savePosition: false,
				resumePosition: null,
				playbackDiagnostics: false,
			},
		],
		[
			'positions off',
			{ savePlayerPosition: false },
			{
				recordHistory: true,
				savePosition: false,
				resumePosition: null,
				playbackDiagnostics: false,
			},
		],
		[
			'diagnostics on and SponsorBlock off',
			{ playbackDiagnostics: true, sponsorblock: false },
			{ recordHistory: true, savePosition: true, resumePosition: 12, playbackDiagnostics: true },
		],
	])(
		'is the same from the page and the API for an account with %s',
		async (_name, changed, { resumePosition, ...expected }) => {
			const user = userFactory.build({ preferences: { ...DEFAULT_PREFERENCES, ...changed } })
			const document = await loaded(user)
			const spec = playerSpecFromDocument(document)
			const rendered: unknown = JSON.parse(playerSpecJson(watchPlayerSpec(document, user, null)))

			expect(rendered).toEqual(spec)
			expect(spec).toMatchObject({ ...expected, spec: { resumePosition } })
		},
	)

	it('is the same from the page and the API for an anonymous viewer, with the ticket', async () => {
		const document = await loaded(null, { gate: { ticket: 'signed', refused: {} } })
		const spec = playerSpecFromDocument(document)
		const rendered: unknown = JSON.parse(playerSpecJson(watchPlayerSpec(document, null, 'signed')))

		expect(rendered).toEqual(spec)
		expect(spec).toMatchObject({
			ticket: 'signed',
			isAuthenticated: false,
			recordHistory: false,
			savePosition: true,
		})
	})

	it('keeps a signed-in viewer signed in when the viewer part failed', async () => {
		const user = userFactory.build()

		const document = await loaded(user, {
			lookups: {
				comments: () => null,
				playlists: () => {
					throw new Error('locked')
				},
			},
		})

		expect(document.viewer).toBeNull()
		expect(playerSpecFromDocument(document)).toEqual(watchPlayerSpec(document, user, null))
	})

	it('cannot end the script it is written into', async () => {
		const title = '</script><!--<script>'
		const { spec, ...rest } = watchPlayerSpec(await loaded(), null, null)
		const json = playerSpecJson({ ...rest, spec: { ...spec, title } })

		expect(json).not.toContain('<')
		expect(JSON.parse(json)).toMatchObject({ spec: { title } })
	})
})
