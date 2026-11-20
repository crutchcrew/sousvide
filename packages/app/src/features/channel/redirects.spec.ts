import { afterEach, describe, expect, it, mock, spyOn } from 'bun:test'

import * as channel from '#/server/channel'
import * as youtubeModule from '#/server/youtube'

import { channelRedirect, embedRedirect, resultsRedirect } from './server/redirects'
import { resolveChannelUrl } from './server/resolve'

const id = 'UCresolveurlxxxxxxxxxxxx'

describe('redirects', () => {
	afterEach(() => {
		mock.restore()
	})

	it.each([
		'@example',
		'example',
		'/c/example',
		'/user/example',
		'https://www.youtube.com/@example',
	])('resolves %s through resolveURL', async (input) => {
		const resolveURL = mock().mockResolvedValue({ payload: { browseId: id } })
		// oxlint-disable-next-line typescript/no-unsafe-type-assertion, anti-slop/no-chained-type-assertions -- SAFETY: Resolver fake implements only resolveURL.
		spyOn(youtubeModule, 'youtube').mockResolvedValue({ resolveURL } as unknown as Awaited<
			ReturnType<typeof youtubeModule.youtube>
		>)
		expect(await resolveChannelUrl(input)).toBe(id)
	})

	it('follows a handle that resolves to a legacy vanity URL to its channel', async () => {
		const resolveURL = mock()
			.mockResolvedValueOnce({ payload: { url: 'https://www.youtube.com/Vanity' } })
			.mockResolvedValueOnce({ payload: { browseId: id } })

		// oxlint-disable-next-line typescript/no-unsafe-type-assertion, anti-slop/no-chained-type-assertions -- SAFETY: Resolver fake implements only resolveURL.
		spyOn(youtubeModule, 'youtube').mockResolvedValue({ resolveURL } as unknown as Awaited<
			ReturnType<typeof youtubeModule.youtube>
		>)

		expect({ id: await resolveChannelUrl('@Vanity'), calls: resolveURL.mock.calls }).toEqual({
			id,
			calls: [['https://www.youtube.com/@Vanity'], ['https://www.youtube.com/Vanity']],
		})
	})

	it('does not follow a handle that resolves to a page outside YouTube', async () => {
		const resolveURL = mock().mockResolvedValue({ payload: { url: 'https://example.com/x' } })
		// oxlint-disable-next-line typescript/no-unsafe-type-assertion, anti-slop/no-chained-type-assertions -- SAFETY: Resolver fake implements only resolveURL.
		spyOn(youtubeModule, 'youtube').mockResolvedValue({ resolveURL } as unknown as Awaited<
			ReturnType<typeof youtubeModule.youtube>
		>)

		expect({
			id: await resolveChannelUrl('@offsite'),
			calls: resolveURL.mock.calls.length,
		}).toEqual({ id: null, calls: 1 })
	})

	it('validates UC ids with getChannelInfo and redirects to the encoded handle and tab', async () => {
		const info = spyOn(channel, 'getChannelInfo').mockResolvedValue({
			id,
			displayName: 'Example',
			handle: 'example',
			avatarUrl: null,
		})

		const response = await channelRedirect(id, 'streams')
		expect({ status: response.status, location: response.headers.get('Location') }).toEqual({
			status: 302,
			location: '/@example/streams',
		})
		expect(info).toHaveBeenCalled()
	})

	it.each([
		['shows', '/@example/shows'],
		['community', '/@example/posts'],
		['posts', '/@example/posts'],
	])('redirects the %s tab to %s', async (tab, location) => {
		spyOn(channel, 'getChannelInfo').mockResolvedValue({
			id,
			displayName: 'Example',
			handle: 'example',
			avatarUrl: null,
		})

		const response = await channelRedirect(id, tab)

		expect(response.headers.get('Location')).toBe(location)
	})

	it.each([
		['about', '/@example'],
		[undefined, '/@example'],
	])('redirects the %s tab to %s', async (tab, location) => {
		spyOn(channel, 'getChannelInfo').mockResolvedValue({
			id,
			displayName: 'Example',
			handle: 'example',
			avatarUrl: null,
		})

		const response = await channelRedirect(id, tab)

		expect(response.headers.get('Location')).toBe(location)
	})

	it.each([
		['community', `/channel/${id}/posts`],
		['about', `/channel/${id}`],
	])('redirects a channel without a handle from %s to %s', async (tab, location) => {
		spyOn(channel, 'getChannelInfo').mockResolvedValue({
			id,
			displayName: 'Example',
			handle: null,
			avatarUrl: null,
		})

		const response = await channelRedirect(id, tab, '?si=share')

		expect({ status: response.status, location: response.headers.get('Location') }).toEqual({
			status: 302,
			location: `${location}?si=share`,
		})
	})

	it('rejects external URLs and unsafe tab paths', async () => {
		expect(await resolveChannelUrl('https://example.com/@test')).toBeNull()
		const response = await channelRedirect(id, '../watch')
		expect(response.status).toBe(404)
	})

	it('redirects LibRedirect embed and search paths using the app query names', () => {
		const embed = embedRedirect('dQw4w9WgXcQ')
		const results = resultsRedirect(new URL('https://local/results?search_query=a%26b'))
		expect([
			embed.status,
			embed.headers.get('Location'),
			results.status,
			results.headers.get('Location'),
		]).toEqual([302, '/watch?v=dQw4w9WgXcQ', 302, '/search?q=a%26b'])
	})
})
