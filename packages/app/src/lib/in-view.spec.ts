import { beforeEach, describe, expect, it } from 'bun:test'

import { inView, whenInView } from './in-view'

class FakeObserver {
	public static instances: FakeObserver[] = []

	public readonly options: { rootMargin?: string } | undefined

	public observed: Element[] = []

	public disconnected = false

	readonly #callback: (entries: { isIntersecting: boolean }[]) => void

	public constructor(
		callback: (entries: { isIntersecting: boolean }[]) => void,
		options?: { rootMargin?: string },
	) {
		this.#callback = callback
		this.options = options
		FakeObserver.instances.push(this)
	}

	public observe(node: Element): void {
		this.observed.push(node)
	}

	public disconnect(): void {
		this.disconnected = true
	}

	public report(...flags: boolean[]): void {
		this.#callback(flags.map((isIntersecting) => ({ isIntersecting })))
	}
}

function observer(): FakeObserver {
	const instance = FakeObserver.instances.at(0)

	if (instance === undefined) {
		throw new Error('no observer was created')
	}

	return instance
}

describe('whenInView', () => {
	// SAFETY: the fake observer only stores the node, so any object stands in for an element.
	// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- see the SAFETY note above
	const node = new EventTarget() as Element
	let calls = 0

	function count(): void {
		calls += 1
	}

	beforeEach(() => {
		FakeObserver.instances = []
		calls = 0
	})

	it('watches the node with a margin below the viewport', () => {
		whenInView(node, count, { Observer: FakeObserver })

		expect(observer()).toMatchObject({
			observed: [node],
			options: { rootMargin: '0px 0px 400px 0px' },
		})
	})

	it('takes a different margin', () => {
		whenInView(node, count, { Observer: FakeObserver, rootMargin: '10px' })

		expect(observer().options).toEqual({ rootMargin: '10px' })
	})

	it('does not call back before the node is seen', () => {
		whenInView(node, count, { Observer: FakeObserver })

		expect(calls).toBe(0)
	})

	it('ignores entries that are not intersecting', () => {
		whenInView(node, count, { Observer: FakeObserver })

		observer().report(false, false)

		expect(calls).toBe(0)
		expect(observer().disconnected).toBe(false)
	})

	it('calls back once and stops watching on the first intersection', () => {
		whenInView(node, count, { Observer: FakeObserver })

		observer().report(false, true)
		observer().report(true)

		expect(calls).toBe(1)
		expect(observer().disconnected).toBe(true)
	})

	it('stops watching when cleaned up', () => {
		const stop = whenInView(node, count, { Observer: FakeObserver })

		stop()

		expect(observer().disconnected).toBe(true)
	})

	it('works as an attachment', () => {
		const stop = inView(count, { Observer: FakeObserver })(node)

		observer().report(true)
		stop?.()

		expect(calls).toBe(1)
	})
})
