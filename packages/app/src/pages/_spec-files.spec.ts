import { Glob } from 'bun'
import { describe, expect, it } from 'bun:test'

describe('src/pages', () => {
	it('hides every spec from the router, which would serve it as a route', () => {
		const specs = [...new Glob('**/*.spec.ts').scanSync({ cwd: import.meta.dir })]

		const routed = specs.filter((spec) => !spec.split('/').some((part) => part.startsWith('_')))

		expect(specs.length).toBeGreaterThan(0)
		expect(routed).toEqual([])
	})
})
