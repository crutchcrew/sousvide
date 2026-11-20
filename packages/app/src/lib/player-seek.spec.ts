import { describe, expect, it } from 'bun:test'

import { onPlayerSeek, seekPlayer } from './player-seek'

describe('player seek', () => {
	it('delivers the requested seconds to a listener', () => {
		const target = new EventTarget()
		const received: number[] = []
		onPlayerSeek((seconds) => {
			received.push(seconds)
		}, target)

		seekPlayer(90, target)
		seekPlayer(0, target)

		expect(received).toEqual([90, 0])
	})

	it.each([-1, Number.NaN, Number.POSITIVE_INFINITY])('ignores %p seconds', (seconds) => {
		const target = new EventTarget()
		const received: number[] = []
		onPlayerSeek((value) => {
			received.push(value)
		}, target)

		seekPlayer(seconds, target)

		expect(received).toEqual([])
	})

	it('ignores events without a numeric detail', () => {
		const target = new EventTarget()
		const received: number[] = []
		onPlayerSeek((seconds) => {
			received.push(seconds)
		}, target)

		target.dispatchEvent(new CustomEvent('sousvide:seek', { detail: { seconds: '12' } }))
		target.dispatchEvent(new CustomEvent('sousvide:seek'))
		target.dispatchEvent(new Event('sousvide:seek'))

		expect(received).toEqual([])
	})

	it('stops delivering once the remover has run', () => {
		const target = new EventTarget()
		const received: number[] = []

		const remove = onPlayerSeek((seconds) => {
			received.push(seconds)
		}, target)

		remove()
		seekPlayer(5, target)

		expect(received).toEqual([])
	})
})
