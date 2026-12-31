import { describe, expect, it } from 'bun:test'

import { resumeAt } from './resume'

describe('resumeAt', () => {
	it.each([
		['a long video', 300, 600],
		['a long video just before its last 5%', 569, 600],
		['a short video', 5, 10],
		['a short video just before its last two seconds', 7.9, 10],
	])('resumes %s where the viewer left it', (_name, position, duration) => {
		expect(resumeAt(position, duration)).toBe(position)
	})

	it.each([
		['in the last 5% of a long video', 570, 600],
		['at the end of a short video', 10, 10],
		['at the length YouTube rounded down', 4, 4.337],
		['at the end of a video whose length YouTube rounded up', 9.52, 10],
		['at the last position saved within a second of the end', 10, 10.9],
		['at the end of a one-second video', 1, 1],
		['at the start', 0, 600],
	])('starts over for a viewer who left %s', (_name, position, duration) => {
		expect(resumeAt(position, duration)).toBeNull()
	})

	it('starts over without a position or a length', () => {
		expect([resumeAt(null, 600), resumeAt(30, null)]).toEqual([null, null])
	})
})
