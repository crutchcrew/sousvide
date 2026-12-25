import { argv, file, gzipSync, inspect } from 'bun'
import { join, resolve } from 'node:path'

import { invariant } from '@crutchcrew/invariant'
import { Window } from 'happy-dom'
import * as v from 'valibot'

import { fetchShaka, upstreamVersion } from './lib/fetch.ts'
import { BundleMembers, BundleModule, type Members } from './lib/shaka-api.ts'
import { checkManifests } from './smoke-manifests.ts'
import { checkMuxedTransmux } from './smoke-muxed.ts'
import { checkPackedTransmux } from './smoke-packed.ts'
import { checkTransmux } from './smoke-transmux.ts'

// The package to check: this build's dist/ by default, or a directory such as the app's installed copy
const packageDir = resolve(argv.at(2) ?? join(import.meta.dir, '..', 'dist'))

const bundlePath = join(packageDir, 'index.js')

// Shaka reads `self`, `window`, `document` and `navigator` at load time
const dom = new Window({
	url: 'http://localhost/',
})

const failures: string[] = []

function check(ok: boolean, what: string): void {
	if (!ok) {
		failures.push(what)
	}
}

try {
	// The window's own properties, read as `dom[key]` would: a getter runs against the window
	for (const [key, descriptor] of Object.entries(Object.getOwnPropertyDescriptors(dom))) {
		if (key in globalThis) {
			continue
		}

		Object.defineProperty(globalThis, key, {
			value: descriptor.get ? descriptor.get.call(dom) : descriptor.value,
			configurable: true,
			writable: true,
		})
	}

	Object.assign(globalThis, { window: dom })
	Object.defineProperty(globalThis, 'navigator', {
		value: dom.navigator,
		configurable: true,
		writable: true,
	})
	Object.assign(globalThis, { document: dom.document, self: globalThis })

	const bundle: unknown = await import(bundlePath)
	const { default: shaka } = v.parse(BundleModule, bundle)
	const members = v.parse(BundleMembers, shaka)

	const present = [
		'Player',
		'dash.DashParser',
		'hls.HlsParser',
		'net.HttpFetchPlugin',
		'util.EventManager',
		'util.AbortableOperation',
		// Enums the app reads; inlining their values must leave the objects in place
		'net.NetworkingEngine.RequestType.SEGMENT',
		'net.NetworkingEngine.PluginPriority.PREFERRED',
		'util.Error.Severity.CRITICAL',
		'util.Error.Category.NETWORK',
		'util.Error.Code.HTTP_ERROR',
		'config.CodecSwitchingStrategy.SMOOTH',
	]

	for (const path of present) {
		const found = path.split('.').reduce<Members | undefined>((node, key) => node?.[key], members)
		check(found !== undefined, `missing shaka.${path}`)
	}

	for (const path of ['ui', 'offline', 'cast']) {
		check(members[path] === undefined, `shaka.${path} should be absent`)
	}

	try {
		shaka.polyfill.installAll()
	} catch (error) {
		failures.push(`polyfill.installAll() threw: ${error instanceof Error ? error : inspect(error)}`)
	}

	// Private names the app reads or sets by name must survive property mangling
	try {
		const player = new shaka.Player()

		for (const name of ['mediaSourceEngine_', 'video_']) {
			check(Object.hasOwn(player, name), `Player.${name} was mangled`)
		}

		await player.destroy()
		check(
			/\bthis\.mediaSource_\s*=/u.test(shaka.media.MediaSourceEngine.toString()),
			'MediaSourceEngine.mediaSource_ was mangled',
		)
	} catch (error) {
		failures.push(
			`reserved private check threw: ${error instanceof Error ? error : inspect(error)}`,
		)
	}

	// Patch 0001, init segments
	try {
		const operation = new shaka.util.AbortableOperation(
			new Promise<never>(() => {
				// Never settles: the operation stays in flight
			}),
			async () => {
				// Nothing to cancel
			},
		)

		const stream = { type: 'video', id: 1, segmentIndex: {} }
		const prefetch = new shaka.media.SegmentPrefetch(1, stream, () => operation, false)
		const init = new shaka.media.InitSegmentReference(() => [], 0, null)
		// oxlint-disable-next-line eslint/no-void -- left in flight on purpose: the checks read the prefetcher's state before it settles
		void prefetch.prefetchInitSegment(init)
		check(prefetch.getPrefetchedSegment(init) === operation, 'prefetched init segment not reused')
		// oxlint-disable-next-line eslint/no-void -- not awaited on purpose: the next check runs right after the abort, as before
		void operation.abort()
		check(prefetch.getPrefetchedSegment(init) === null, 'aborted init prefetch still handed out')
	} catch (error) {
		failures.push(`SegmentPrefetch check threw: ${error instanceof Error ? error : inspect(error)}`)
	}

	// Patch 0001, media segments
	try {
		const operation = new shaka.util.AbortableOperation(
			new Promise<never>(() => {
				// Never settles: the operation stays in flight
			}),
			async () => {
				// Nothing to cancel
			},
		)

		const segment = new shaka.media.SegmentReference(0, 5, () => [], 0, null, null, 0, 0, Infinity)
		const references = [segment]

		const segmentIndex = {
			getIteratorForTime: () => ({ next: () => ({ value: references.shift() ?? null }) }),
		}

		const stream = { type: 'video', id: 1, segmentIndex }
		const prefetch = new shaka.media.SegmentPrefetch(1, stream, () => operation, false)
		// oxlint-disable-next-line eslint/no-void -- left in flight on purpose: the checks read the prefetcher's state before it settles
		void prefetch.prefetchSegmentsByTime(0)
		check(prefetch.getPrefetchedSegment(segment) === operation, 'prefetched segment not reused')
		// oxlint-disable-next-line eslint/no-void -- not awaited on purpose: the next check runs right after the abort, as before
		void operation.abort()
		check(
			prefetch.getPrefetchedSegment(segment) === null,
			'aborted segment prefetch still handed out',
		)
	} catch (error) {
		failures.push(
			`SegmentPrefetch media check threw: ${error instanceof Error ? error : inspect(error)}`,
		)
	}

	// Fixed upstream in 5.2.18: a failed prefetch is dropped
	try {
		const failure = new shaka.util.Error(
			shaka.util.Error.Severity.RECOVERABLE,
			shaka.util.Error.Category.NETWORK,
			shaka.util.Error.Code.BAD_HTTP_STATUS,
		)

		const operation = shaka.util.AbortableOperation.failed(failure)
		const stream = { type: 'video', id: 1, segmentIndex: {} }
		const prefetch = new shaka.media.SegmentPrefetch(1, stream, () => operation, false)
		const init = new shaka.media.InitSegmentReference(() => [], 0, null)
		await prefetch.prefetchInitSegment(init).catch(() => {
			// The failure is the point; the check below reads what the prefetcher kept
		})
		check(prefetch.getPrefetchedSegment(init) === null, 'failed init prefetch still handed out')
	} catch (error) {
		failures.push(
			`SegmentPrefetch failure check threw: ${error instanceof Error ? error : inspect(error)}`,
		)
	}

	try {
		failures.push(...(await checkManifests(shaka)))
	} catch (error) {
		failures.push(`manifest check threw: ${error instanceof Error ? error : inspect(error)}`)
	}

	try {
		const worker = join(packageDir, 'transmuxer-worker.js')
		failures.push(
			...(await checkTransmux(shaka, worker)),
			...(await checkMuxedTransmux(shaka)),
			...(await checkPackedTransmux(shaka)),
		)
	} catch (error) {
		failures.push(`transmux check threw: ${error instanceof Error ? error : inspect(error)}`)
	}

	const bytes = await file(bundlePath).bytes()
	const raw = bytes.byteLength
	const gz = gzipSync(bytes).byteLength
	invariant.log(`index.js: ${(raw / 1024).toFixed(1)} KB raw, ${(gz / 1024).toFixed(1)} KB gzip`)

	const pkgFile = join(packageDir, 'package.json')
	const { version } = v.parse(v.object({ version: v.string() }), await file(pkgFile).json())
	const upstreamRoot = await fetchShaka(upstreamVersion(version))
	const upstreamFile = join(upstreamRoot, 'dist', 'shaka-player.compiled.js')
	const upstreamGz = gzipSync(await file(upstreamFile).bytes()).byteLength
	invariant.log(
		`upstream compiled.js: ${(upstreamGz / 1024).toFixed(1)} KB gzip (ours must be below)`,
	)
	check(gz < upstreamGz, `gzip ${gz} B is not below upstream's ${upstreamGz} B`)

	if (failures.length > 0) {
		throw new Error(failures.join('\n'))
	}

	invariant.log('smoke ok')
} finally {
	await dom.happyDOM.close()
}
