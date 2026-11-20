import { type } from 'arktype'

import { assertSchema, nonEmpty, positiveNumber, registerProbe, SAMPLES } from '#/server/canary'
import { youtube } from '#/server/youtube'

import { mintPoToken } from './po-token'
import { fetchPlayer } from './resolve'

const format = type({ 'url?': 'string', 'signatureCipher?': 'string', 'cipher?': 'string' })

// Same playable fields checked by probe-clients.ts and sabr-stream.ts.
const player = type({
	videoDetails: {
		videoId: type.unit(SAMPLES.video),
		title: nonEmpty,
		lengthSeconds: type('string | number').pipe(Number, positiveNumber),
	},
	playabilityStatus: { status: "'OK'" },
	'streamingData?': {
		'formats?': format.array(),
		'adaptiveFormats?': format.array(),
		'serverAbrStreamingUrl?': 'string',
	},
	'playerConfig?': {
		'mediaCommonConfig?': {
			'mediaUstreamerRequestConfig?': { 'videoPlaybackUstreamerConfig?': 'unknown' },
		},
	},
}).narrow((data, ctx) => {
	const streaming = data.streamingData
	const formats = [...(streaming?.formats ?? []), ...(streaming?.adaptiveFormats ?? [])]

	const sabr =
		// oxlint-disable-next-line typescript/strict-boolean-expressions
		streaming?.serverAbrStreamingUrl &&
		data.playerConfig?.mediaCommonConfig?.mediaUstreamerRequestConfig?.videoPlaybackUstreamerConfig

	return (
		// oxlint-disable-next-line typescript/prefer-nullish-coalescing, typescript/strict-boolean-expressions
		formats.some((item) => item.url || item.signatureCipher || item.cipher) ||
		Boolean(sabr) ||
		ctx.mustBe('a player response with playable formats or SABR config')
	)
})

const poToken = nonEmpty.describe('a non-empty PO token')

registerProbe('player', async () => {
	const { data } = await fetchPlayer(await youtube(), SAMPLES.video, { client: 'VISIONOS' })
	assertSchema(player, data)
})

registerProbe('po-token', async () => {
	assertSchema(poToken, await mintPoToken(SAMPLES.video))
})
