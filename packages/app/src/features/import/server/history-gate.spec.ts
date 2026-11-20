import { describe, expect, it } from 'bun:test'

import { createHistoryGate } from './history-gate'

describe('createHistoryGate', () => {
	it('allows one import per user until it is released', () => {
		const gate = createHistoryGate(2)
		const release = gate.claimUser('alice')
		expect(release).not.toBeNull()
		expect(gate.claimUser('alice')).toBeNull()
		expect(gate.claimUser('bob')).not.toBeNull()
		release?.()
		expect(gate.claimUser('alice')).not.toBeNull()
	})

	it('allows only the configured number of slots at once, and frees one when released', () => {
		const gate = createHistoryGate(2)
		const first = gate.claimSlot()
		expect(gate.claimSlot()).not.toBeNull()
		expect(gate.claimSlot()).toBeNull()
		first?.()
		first?.()
		expect(gate.claimSlot()).not.toBeNull()
		expect(gate.claimSlot()).toBeNull()
	})
})
