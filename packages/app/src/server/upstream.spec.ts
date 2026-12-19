import { afterEach, describe, expect, it, setSystemTime } from 'bun:test'

import {
	circuitStates,
	guard,
	isBrowseDegraded,
	isRssDegraded,
	isYoutubeDegraded,
	type Upstream,
	UpstreamHttpError,
} from './upstream'

const start = new Date('2026-12-19T00:00:00Z')

async function openCircuit(upstream: Upstream): Promise<void> {
	const error =
		upstream === 'rss'
			? new UpstreamHttpError(503)
			: Object.assign(new Error('Connection reset'), { code: 'ECONNRESET' })

	for (let attempt = 0; attempt < (upstream === 'rss' ? 3 : 5); attempt += 1) {
		const call = guard(upstream, async () => {
			throw error
		})

		// oxlint-disable-next-line eslint/no-await-in-loop -- Each call advances the same circuit.
		const [result] = await Promise.allSettled([call])

		expect(result).toEqual({ status: 'rejected', reason: error })
	}

	expect(circuitStates()[upstream]).toBe('open')
}

describe('upstream degradation', () => {
	afterEach(() => {
		setSystemTime()

		for (const circuit of Object.values(globalThis.sousvideUpstreamCircuits ?? {})) {
			Object.assign(circuit, {
				state: 'closed',
				failures: 0,
				openedAt: 0,
				probing: false,
				generation: 0,
			})
		}
	})

	it('shows the RSS notice and skips feed work during an RSS-only outage', async () => {
		await openCircuit('rss')

		expect(circuitStates()['innertube-browse']).toBe('closed')
		expect(isBrowseDegraded()).toBe(false)
		expect(isRssDegraded()).toBe(true)
		expect(isYoutubeDegraded()).toBe(true)
	})

	it('shows the global banner and skips feed work during a browse-only outage', async () => {
		await openCircuit('innertube-browse')

		expect(circuitStates().rss).toBe('closed')
		expect(isBrowseDegraded()).toBe(true)
		expect(isRssDegraded()).toBe(false)
		expect(isYoutubeDegraded()).toBe(true)
	})

	it('shows both notices when both feed circuits are open', async () => {
		await openCircuit('rss')
		await openCircuit('innertube-browse')

		expect(isBrowseDegraded()).toBe(true)
		expect(isRssDegraded()).toBe(true)
		expect(isYoutubeDegraded()).toBe(true)
	})

	it('keeps the RSS notice through half-open and clears it after a successful probe', async () => {
		setSystemTime(start)
		await openCircuit('rss')
		setSystemTime(start.getTime() + 10 * 60_000)

		expect(isRssDegraded()).toBe(true)
		expect(circuitStates().rss).toBe('half-open')
		expect(isBrowseDegraded()).toBe(false)
		expect(isYoutubeDegraded()).toBe(false)

		await guard('rss', async () => 'recovered')

		expect(circuitStates().rss).toBe('closed')
		expect(isRssDegraded()).toBe(false)
		expect(isBrowseDegraded()).toBe(false)
		expect(isYoutubeDegraded()).toBe(false)
	})

	it.each(['innertube-player', 'innertube-player-ios', 'botguard'] as const)(
		'leaves both notices off when only %s is open',
		async (upstream) => {
			await openCircuit(upstream)

			expect(isBrowseDegraded()).toBe(false)
			expect(isRssDegraded()).toBe(false)
			expect(isYoutubeDegraded()).toBe(false)
		},
	)
})
