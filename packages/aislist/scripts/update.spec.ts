import { describe, expect, it } from 'bun:test'

import {
	extractChannelId,
	MIRROR_URL,
	updateAislist,
	UPSTREAM_URL,
	type UpdateDeps,
} from './update'

const fillerIds = Array.from({ length: 1000 }, (_, index) => `UC${String(index).padStart(22, '0')}`)

const csvId = `UC${'csv'.padEnd(22, '0')}`

const mirrorId = `UC${'mirror'.padEnd(22, '0')}`

const csvRow = `handle,channelId\n@csv,${csvId}\n`

const youtubeId = `UC${'youtube'.padEnd(22, '0')}`

function stubDeps(
	options: { upstream?: string; mirror?: string | null; pages?: Record<string, Response> } = {},
) {
	const { upstream = ['@csv', '@mirror', '@youtube', '@gone', ...fillerIds].join('\n') } = options

	const mirror =
		options.mirror === undefined ? `handle,channel_id\n@Mirror,${mirrorId}\n` : options.mirror

	const pages = options.pages ?? {
		'https://www.youtube.com/@youtube': new Response(
			`<link rel="canonical" href="https://www.youtube.com/channel/${youtubeId}">`,
		),
		'https://www.youtube.com/@gone': new Response('', { status: 404 }),
	}

	const requested: string[] = []
	const sleeps: number[] = []
	let clock = 0

	const deps: UpdateDeps = {
		async fetch(url) {
			requested.push(url)

			// Stands in for the network round trip.
			await Promise.resolve()

			if (url === UPSTREAM_URL) {
				return new Response(upstream)
			}

			if (url === MIRROR_URL) {
				return mirror === null ? new Response('', { status: 500 }) : new Response(mirror)
			}

			return pages[url]?.clone() ?? new Response('', { status: 429 })
		},
		now: () => clock,
		async sleep(ms) {
			await Promise.resolve()
			sleeps.push(ms)
			clock += ms
		},
	}

	return { deps, requested, sleeps }
}

describe('updateAislist', () => {
	describe('resolution order', () => {
		it('uses the bare id, then the existing row, then the mirror, then YouTube', async () => {
			const { deps, requested } = stubDeps()
			const { csv, summary } = await updateAislist(csvRow, { deps })

			expect(csv.split('\n').slice(0, 6)).toEqual([
				'handle,channelId',
				`@csv,${csvId}`,
				`@mirror,${mirrorId}`,
				`@youtube,${youtubeId}`,
				'@gone,',
				`${fillerIds[0]},${fillerIds[0]}`,
			])
			expect(summary).toEqual({
				entries: 1004,
				resolved: 1003,
				newlyResolved: 2,
				unresolved: 1,
				lookups: 2,
			})
			expect(requested.filter((url) => url.startsWith('https://www.youtube.com/'))).toEqual([
				'https://www.youtube.com/@youtube',
				'https://www.youtube.com/@gone',
			])
		})

		it('drops comments and blank lines, trims entries and removes duplicates', async () => {
			const upstream = `! Title\r\n!\r\n\r\n@csv\r\n  ${fillerIds.join('\n')}  \n@csv\n`
			const { csv, summary } = await updateAislist(csvRow, { deps: stubDeps({ upstream }).deps })

			expect(csv.split('\n').slice(0, 3)).toEqual([
				'handle,channelId',
				`@csv,${csvId}`,
				`${fillerIds[0]},${fillerIds[0]}`,
			])
			expect(summary.entries).toBe(1001)
		})

		it('retries an existing row that is still unresolved', async () => {
			const { deps } = stubDeps()
			const { csv } = await updateAislist('handle,channelId\n@youtube,\n', { deps })

			expect(csv).toContain(`@youtube,${youtubeId}`)
		})

		it('matches mirror handles regardless of case and survives a failing mirror', async () => {
			const withMirror = await updateAislist('', { deps: stubDeps().deps })
			const withoutMirror = await updateAislist('', { deps: stubDeps({ mirror: null }).deps })

			expect(withMirror.csv).toContain(`@mirror,${mirrorId}`)
			expect(withoutMirror.csv).toContain('@mirror,\n')
		})
	})

	describe('YouTube lookups', () => {
		it('stops at the cap and leaves the rest empty', async () => {
			const { deps, requested } = stubDeps()
			const { csv, summary } = await updateAislist(csvRow, { maxLookups: 1, deps })

			expect(csv).toContain(`@youtube,${youtubeId}`)
			expect(csv).toContain('@gone,\n')
			expect(summary.lookups).toBe(1)
			expect(requested.filter((url) => url.startsWith('https://www.youtube.com/'))).toHaveLength(1)
		})

		it('waits between lookups', async () => {
			const { deps, sleeps } = stubDeps()

			await updateAislist(csvRow, { deps })

			expect(sleeps).toEqual([250])
		})

		it('gives up for the run after repeated failures but not after 404s', async () => {
			const handles = Array.from({ length: 8 }, (_, index) => `@blocked${index}`)
			const upstream = [...handles, ...fillerIds].join('\n')
			const { deps } = stubDeps({ upstream, mirror: '', pages: {} })
			const { summary } = await updateAislist('', { deps })

			expect(summary.lookups).toBe(5)

			const gone = Object.fromEntries(
				handles.map((handle) => [
					`https://www.youtube.com/${handle}`,
					new Response('', { status: 404 }),
				]),
			)

			const result = await updateAislist('', {
				deps: stubDeps({ upstream, mirror: '', pages: gone }).deps,
			})

			expect(result.summary.lookups).toBe(8)
		})
	})

	describe('guards', () => {
		it('fails when the upstream list is too short', async () => {
			const { deps } = stubDeps({ upstream: '! comment\n@only\n' })

			// oxlint-disable-next-line typescript/await-thenable, typescript/no-confusing-void-expression -- Bun's rejection matcher returns a promise despite its void type
			await expect(updateAislist(csvRow, { deps })).rejects.toThrow('upstream list has 1 entries')
		})

		it('fails when the upstream list cannot be fetched', async () => {
			const { deps } = stubDeps()

			const failing: UpdateDeps = {
				...deps,
				fetch: async () => new Response('', { status: await Promise.resolve(503) }),
			}

			// oxlint-disable-next-line typescript/await-thenable, typescript/no-confusing-void-expression -- Bun's rejection matcher returns a promise despite its void type
			await expect(updateAislist('', { deps: failing })).rejects.toThrow('answered 503')
		})
	})

	describe('extractChannelId', () => {
		it('prefers the canonical link over embedded page data', () => {
			const html = `"channelId":"${mirrorId}" <link rel="canonical" href="https://www.youtube.com/channel/${youtubeId}">`

			expect(extractChannelId(html)).toBe(youtubeId)
		})

		it('falls back to the embedded channel id and returns null without one', () => {
			expect(extractChannelId(`{"channelId":"${mirrorId}"}`)).toBe(mirrorId)
			expect(extractChannelId('<html>consent</html>')).toBeNull()
		})
	})
})
