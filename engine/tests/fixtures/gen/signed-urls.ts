import { createAirplayUrls } from '../../../../packages/app/src/server/auth/airplay-urls'
import { createSigner } from '../../../../packages/app/src/server/auth/signed-urls'
import {
	dashManifestUrl,
	auxUrl,
	storyboardUrl,
	verifyAuxUrl,
	verifyDashManifest,
	verifyVideoplayback,
	videoplaybackUrl,
} from '../../../../packages/app/src/server/invidious/media-urls'
import { clock, KEYSETS, NOW_S, START, GENERATED_BY, writeFixture } from './common'

const ORIGIN = 'https://tube.example'

type Value = string | number

const VALUE_SETS: Value[][] = [
	['v1', 'DLOQOUWmRpI', NOW_S + 60, 'master.m3u8', 'https://manifest.googlevideo.com/x?a=1&b=2'],
	['v1', `quote " backslash \\ slash / tab \t newline \n nul \0 del \u007F`],
	['v1', "é\u{1F600}\u2028\u2029<>&'"],
	['v1', -5, 0, 9_007_199_254_740_991],
	[],
]

/** The generic signer, the AirPlay URLs and the Invidious media URLs, from the real modules. */
export async function signedUrlFixtures(): Promise<void> {
	const signers = []

	for (const [info, maxTtlSeconds] of [
		['sousvide invidious media v1', 6 * 60 * 60],
		['sousvide airplay v1', 6 * 60 * 60],
		['some other context', 60],
	] as const) {
		for (const keyset of ['primary', 'rotated', 'unicode'] as const) {
			// oxlint-disable-next-line eslint/no-await-in-loop -- a handful of signers
			const signer = await createSigner({ secrets: KEYSETS[keyset], info, maxTtlSeconds })
			// oxlint-disable-next-line eslint/no-await-in-loop -- a handful of signers
			const old = await createSigner({ secrets: KEYSETS.primary, info, maxTtlSeconds })

			for (const values of VALUE_SETS) {
				const claims = { exp: NOW_S + 60, values }
				const signature = signer.sign(claims)
				const oldSignature = old.sign(claims)

				const checks = [
					['own signature', NOW_S + 60, signature, NOW_S],
					['old secret', NOW_S + 60, oldSignature, NOW_S],
					['expired', NOW_S + 60, signature, NOW_S + 60],
					['just before expiry', NOW_S + 60, signature, NOW_S + 59],
					['ttl at the cap', NOW_S + 60, signature, NOW_S + 60 - maxTtlSeconds],
					['ttl past the cap', NOW_S + 60, signature, NOW_S + 59 - maxTtlSeconds],
					[
						'tampered',
						NOW_S + 60,
						`${signature.slice(0, -1)}${signature.endsWith('A') ? 'B' : 'A'}`,
						NOW_S,
					],
					['short', NOW_S + 60, signature.slice(1), NOW_S],
					['non-alphabet', NOW_S + 60, `${signature.slice(1)}+`, NOW_S],
					['fractional exp', NOW_S + 60.5, signature, NOW_S],
					['unsafe exp', 2 ** 53, signature, NOW_S],
				] as const

				signers.push({
					info,
					maxTtlSeconds,
					keyset,
					exp: claims.exp,
					values,
					signature,
					verify: checks.map(([name, exp, candidate, now]) => ({
						name,
						exp,
						signature: candidate,
						now,
						valid: signer.verify({ exp, values }, candidate, now),
					})),
				})
			}
		}
	}

	clock.now = START
	const airplay = []

	for (const keyset of ['primary', 'rotated'] as const) {
		// oxlint-disable-next-line eslint/no-await-in-loop -- two keysets
		const urls = await createAirplayUrls({ secrets: KEYSETS[keyset], now: () => clock.now })

		for (const name of ['master.m3u8', 'seg.ts', 'media.m3u8'] as const) {
			const claims = {
				videoId: 'DLOQOUWmRpI',
				exp: NOW_S + 3600,
				name,
				upstream: 'https://manifest.googlevideo.com/api/manifest/hls_variant/expire/1780293600/',
			}

			const signature = urls.sign(claims)

			airplay.push({
				keyset,
				claims,
				signature,
				valid: urls.verify(claims, signature),
				validForOtherName: urls.verify({ ...claims, name: 'seg.bin' }, signature),
				validForOtherUpstream: urls.verify(
					{ ...claims, upstream: `${claims.upstream}x` },
					signature,
				),
			})
		}
	}

	await writeFixture(
		'signed-urls',
		JSON.stringify(
			{ generatedBy: GENERATED_BY, signers, airplay, media: mediaUrlFixtures() },
			null,
			'\t',
		),
	)
}

const UPSTREAMS = [
	'https://rr1---sn-abc.googlevideo.com/videoplayback?expire=1780300000&ei=x&ip=1.2.3.4&id=o-ABC&itag=18&source=youtube&sparams=expire%2Cei%2Cip%2Cid%2Citag&sig=AOq0Q&lsig=XYZ&host=evil',
	'https://rr5---sn-q4fl6n6s.googlevideo.com/videoplayback?expire=1780280000&id=o-DEF&itag=251&signature=ABC%3D%3D&title=a+b%20c&mime=audio%2Fwebm',
	'https://rr2---sn-x.googlevideo.com/videoplayback?expire=1780400000&id=o-X&itag=137&n=a%2Fb&weird=%E2%9C%93&sp=sig&local=1&region=US',
]

const AUX_PATHS = [
	'/vi/DLOQOUWmRpI/hqdefault.jpg',
	'/ggpht/abc=s88-c-k',
	'/vi/DLOQOUWmRpI/hq720.jpg?sqp=-oaymwE&rs=AOn4',
	'/sb/i/DLOQOUWmRpI/storyboard3_L2/M0.jpg?sigh=rs%24AOn&x=a b',
]

const STORYBOARDS = [
	'https://i.ytimg.com/sb/DLOQOUWmRpI/storyboard3_L2/M$M.jpg?sqp=-oay&sigh=rs$AOn4',
	'https://i9.ytimg.com/sb/DLOQOUWmRpI/storyboard3_L1/M$M.jpg?sqp=x',
]

/** Signed `/videoplayback` URLs, and how verification treats them and edited copies, now and after expiry. */
function playbackFixtures() {
	return UPSTREAMS.map((upstreamUrl, index) => {
		const userId = index === 1 ? 'user-1' : null

		const options: Parameters<typeof videoplaybackUrl>[1] = {
			upstreamUrl,
			videoId: 'DLOQOUWmRpI',
			now: NOW_S,
		}

		if (userId !== null) {
			options.userId = userId
		}

		const url = videoplaybackUrl(ORIGIN, options)

		const variants: [string, string][] = [
			['as signed', url],
			['tampered itag', url.replace(/itag=\d+/u, 'itag=22')],
			['duplicated param', `${url}&itag=18`],
			[
				'other user',
				url.includes('svu=') ? url.replace('svu=user-1', 'svu=user-2') : `${url}&svu=user-2`,
			],
			[
				'hex sve',
				url.replace(
					/sve=(?<sve>\d+)/u,
					(_match, sve: string) => `sve=0x${Number(sve).toString(16)}`,
				),
			],
			['sve with spaces', url.replace(/sve=(?<sve>\d+)/u, 'sve=+$<sve>')],
			['re-encoded param', url.replace('source=youtube', 'source=you%74ube')],
		]

		const verify = [NOW_S, NOW_S + 7 * 3600].flatMap((now) =>
			variants.map(([name, candidate]) => {
				const result = verifyVideoplayback(new URL(candidate), now)

				const verified =
					result === null
						? null
						: {
								upstream: result.upstream.href,
								videoId: result.videoId,
								userId: result.userId ?? null,
							}

				return { name, now, url: candidate, result: verified }
			}),
		)

		return { upstreamUrl, userId, url, verify }
	})
}

function dashFixtures() {
	const exp = NOW_S + 3600
	const url = dashManifestUrl(ORIGIN, 'DLOQOUWmRpI', exp)
	const sig = url.split('/').at(-1) ?? ''

	const checks = [
		['DLOQOUWmRpI', NOW_S],
		['DLOQOUWmRpI', exp],
		['DLOQOUWmRpX', NOW_S],
		['short', NOW_S],
	] as const

	return {
		url,
		verify: checks.map(([videoId, now]) => ({
			videoId,
			exp,
			sig,
			now,
			valid: verifyDashManifest(videoId, exp, sig, now),
		})),
	}
}

function auxFixtures() {
	return AUX_PATHS.map((path) => {
		const url = auxUrl(ORIGIN, path, NOW_S)

		const variants: [string, string][] = [
			['as signed', url],
			['other sheet', url.replace('/M0.jpg', '/M7.jpg')],
			['dollar sheet', url.replace('/M0.jpg', '/M$M.jpg')],
			['duplicated sve', `${url}&sve=1`],
			['extra param', `${url}&x=1`],
			['reordered', url.replace(/\?(?<first>[^&]+)&(?<second>[^&]+)/u, '?$<second>&$<first>')],
		]

		const verify = [NOW_S, NOW_S + 7 * 3600].flatMap((now) =>
			variants.map(([name, candidate]) => ({
				name,
				now,
				url: candidate,
				valid: verifyAuxUrl(new URL(candidate), now),
			})),
		)

		return { path, url, verify }
	})
}

/** Invidious media URLs, signed and verified by `server/invidious/media-urls.ts` with the primary keyset. */
function mediaUrlFixtures() {
	return {
		origin: ORIGIN,
		now: NOW_S,
		playback: playbackFixtures(),
		dash: dashFixtures(),
		aux: auxFixtures(),
		storyboards: STORYBOARDS.map((source) => ({
			source,
			url: storyboardUrl(ORIGIN, source, NOW_S),
		})),
	}
}
