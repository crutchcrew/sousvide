import { describe, expect, it } from 'bun:test'

import { Platform, Player, Utils } from 'youtubei.js'

import { evaluatePlayerScript } from './player-script'

// Model the exported URL transformer, rather than downloading YouTube fixture material.
const script = {
	output: `const exportedVars = {
		nsigFunction: (url, sp, sig) => new class {
			constructor() { this.params = new URL(url).searchParams; this.params.set(sp, encodeURIComponent(sig)); }
			get(key) { return this.params.get(key); }
		}()
	};`,
	exported: ['nsigFunction'],
}

describe('evaluatePlayerScript', () => {
	it('passes quoted, escaped and multiline URL values as data', () => {
		const n = 'n"\\\nvalue'
		const sig = 'sig"), (() => { throw new Error("injected") })(), ("'
		const env = { n, sp: 'signature"), (() => { throw new Error("injected") })(), ("', sig }

		const data = {
			...script,
			output: `${script.output}\n${Utils.getNsigProcessorFn(n, env.sp, sig)}`,
		}

		expect(evaluatePlayerScript(data, env)).toEqual({ n, sig })
	})

	it('accepts the actual Player.decipher producer and preserves transformed URL parameters', async () => {
		const original = Platform.shim.eval.bind(Platform.shim)

		try {
			Platform.shim.eval = evaluatePlayerScript
			const player = new Player('test-player', 123, script)
			const n = String.raw`a"\value`
			const sig = String.raw`b"\value`

			const cipher = new URLSearchParams({
				url: `https://example.test/media?n=${encodeURIComponent(n)}`,
				s: sig,
				sp: 'signature',
			}).toString()

			const result = new URL(await player.decipher(undefined, cipher))
			expect(result.searchParams.get('n')).toBe(n)
			expect(result.searchParams.get('signature')).toBe(sig)
		} finally {
			Platform.shim.eval = original
		}
	})

	it('rejects an unrecognized upstream wrapper instead of evaluating it', () => {
		expect(() => evaluatePlayerScript(script, {})).toThrow(
			'Unexpected youtubei.js player script wrapper',
		)
	})
})
