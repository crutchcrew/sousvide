/*
 * The caption tracks YouTube gives every offline video, and their lines as it sends them (`json3`).
 */

/** When each line starts, in milliseconds, and its words. The last one only ends the one before it. */
const lines: [number, string][] = [
	[160, 'so today we are going to take a look at'],
	[2879, 'how the lights in an old theatre work and'],
	[5440, 'why some of them were never switched off'],
	[8120, 'the first thing you notice when you walk'],
	[10_800, 'in is how quiet it gets behind the stage'],
	[13_559, 'and the board over here controls all of'],
	[16_240, 'the lamps above us one row at a time so'],
	[18_960, 'if I bring this one down you can see the'],
	[21_920, 'whole left side go dark while the right'],
	[24_640, 'side stays exactly where it was before'],
	[27_359, 'now they did this by hand every evening'],
	[30_080, 'for almost sixty years without a break'],
	[32_800, 'until the new system came in last spring'],
	[35_520, 'and that is the part I want to show you'],
	[38_240, 'because it still uses the same old wires'],
	[40_960, ''],
]

/** The generated lines on screen at 20.5 s, oldest first. */
export const LINES_AT_20_5 = [
	'the lamps above us one row at a time so',
	'if I bring this one down you can see the',
]

/** Generated captions roll: a line stays while the next one is spoken, and a line break comes between. */
function generatedEvents() {
	return lines.slice(0, -1).flatMap(([start, text], index) => {
		const [next] = lines[index + 1] ?? [start]
		const [end] = lines[index + 2] ?? [next]

		const segs = text.split(' ').map((word, place) => ({
			utf8: place === 0 ? word : ` ${word}`,
			tOffsetMs: place * 200,
			acAsrConf: 0,
		}))

		return [
			{ tStartMs: start, dDurationMs: end - start, wWinId: 1, segs },
			{
				tStartMs: next - 10,
				dDurationMs: end - next + 10,
				wWinId: 1,
				aAppend: 1,
				segs: [{ utf8: '\n' }],
			},
		]
	})
}

/** A written track shows one line at a time. */
function writtenEvents() {
	return [{ tStartMs: 0, dDurationMs: 600_000, segs: [{ utf8: 'Written by a person' }] }]
}

/** What `/api/timedtext` answers for one of `captionTracks`. */
export function timedtext({ searchParams }: URL): Response {
	return Response.json({
		wireMagic: 'pb3',
		pens: [{}],
		wsWinStyles: [{}, { mhModeHint: 2, juJustifCode: 0, sdScrollDir: 3 }],
		wpWinPositions: [{}, { apPoint: 6, ahHorPos: 20, avVerPos: 100, rcRows: 2, ccCols: 40 }],
		events:
			searchParams.get('kind') === 'asr'
				? [
						{ tStartMs: 0, dDurationMs: 600_000, id: 1, wpWinPosId: 1, wsWinStyleId: 1 },
						...generatedEvents(),
					]
				: writtenEvents(),
	})
}

/** The written track comes first, so a test that wants the generated one must really choose it. */
export function captionTracks(videoId: string): object[] {
	const baseUrl = `https://www.youtube.com/api/timedtext?v=${videoId}&lang=en`

	return [
		{ baseUrl, name: { simpleText: 'English' }, vssId: '.en', languageCode: 'en' },
		{
			baseUrl: `${baseUrl}&kind=asr`,
			name: { simpleText: 'English (auto-generated)' },
			vssId: 'a.en',
			languageCode: 'en',
			kind: 'asr',
		},
	]
}
