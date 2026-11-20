import { airplayPath, upstreamExpiry } from '#/server/airplay-master'
import type { AirplayClaims, AirplayName } from '#/server/auth/airplay-urls'

import { masterLines, parseAttributes } from './hls-attributes'
import { isMedia, matchTarget } from './proxy'

export class HlsRewriteError extends Error {
	public constructor(message: string) {
		super(message)
		this.name = 'HlsRewriteError'
	}
}

export interface RewriteOptions {
	videoId: string
	exp: number
	/** The upstream URL the playlist came from; relative URIs resolve against it. */
	playlistUrl: URL
	kind: 'master' | 'media'
	/** Signs one rewritten URL (the route passes `airplayUrls.sign`). */
	sign: (claims: AirplayClaims) => string
	path?: typeof airplayPath
}

const URI_ATTRIBUTE = /^URI="(?<uri>[^"]*)"$/u

// oxlint-disable-next-line eslint/prefer-named-capture-group -- one capture is the comma-separated codec list
const CODECS_ATTRIBUTE = /CODECS="([^"]*)"/u

const APPLE_CODEC = /^(?:avc1|avc3|hvc1|hev1|dvh1|dvhe|mp4a|ac-3|ec-3)/u

/** Keep known segment extensions so AVFoundation can identify media despite upstream MIME types. */
export function segmentName(pathname: string): AirplayName {
	const extension = pathname.slice(pathname.lastIndexOf('.') + 1)

	return extension === 'ts' || extension === 'mp4' || extension === 'm4s'
		? `seg.${extension}`
		: 'seg.bin'
}

function supportsCodecs(line: string): boolean {
	const codecs = CODECS_ATTRIBUTE.exec(line)?.[1]

	return codecs === undefined || codecs.split(',').every((codec) => APPLE_CODEC.test(codec.trim()))
}

/** Marks where each kept variant was; the first marks where the ordered block goes, until the ordered block replaces it. */
const VARIANTS = '#EXT-SOUSVIDE-VARIANTS'

const AAC_LC = 'mp4a.40.2'

const AUDIO_CODEC = /^(?:mp4a|ac-3|ec-3)/u

const START_HEIGHT = 720

interface Variant {
	tag: string
	uri: string
	bandwidth: number
	height: number | null
	audio: string[]
}

function parseVariant(tag: string, uri: string): Variant {
	const codecs = CODECS_ATTRIBUTE.exec(tag)?.[1] ?? ''
	const bandwidth = /[:,]BANDWIDTH=(?<value>\d+)/u.exec(tag)?.groups?.value
	const height = /[:,]RESOLUTION=\d+x(?<value>\d+)/u.exec(tag)?.groups?.value

	return {
		tag,
		uri,
		bandwidth: bandwidth === undefined ? 0 : Number(bandwidth),
		height: height === undefined ? null : Number(height),
		audio: codecs
			.split(',')
			.map((codec) => codec.trim())
			.filter((codec) => AUDIO_CODEC.test(codec)),
	}
}

/*
 * The receiver starts on the first listed variant (RFC 8216 section 6.3.1; Apple's HLS authoring
 * spec says the first variant is the start variant), and AVFoundation avoids switching audio
 * codecs. YouTube lists low-first with HE-AAC (mp4a.40.5) there, which pins playback to 240p. So
 * keep one audio codec (AAC-LC when present) and start on the best variant up to 720p.
 */
function orderVariants(variants: Variant[]): Variant[] {
	const uniform = variants.some((variant) => variant.audio.includes(AAC_LC))
		? variants.filter((variant) => variant.audio.length === 0 || variant.audio.includes(AAC_LC))
		: variants

	const ascending = uniform.toSorted((a, b) => a.bandwidth - b.bandwidth)

	const start =
		ascending.findLast((variant) => variant.height !== null && variant.height <= START_HEIGHT) ??
		ascending.at(0)

	if (start === undefined) {
		return []
	}

	return [start, ...ascending.filter((variant) => variant !== start)]
}

function resolveUri(raw: string, playlistUrl: URL): URL {
	try {
		return new URL(raw, playlistUrl)
	} catch {
		throw new HlsRewriteError(`Invalid playlist URI: ${raw}`)
	}
}

function rewriteUri(raw: string, options: RewriteOptions, playlist: boolean): string {
	const target = resolveUri(raw, options.playlistUrl)

	if (!matchTarget(target) || (!playlist && !isMedia(target))) {
		throw new HlsRewriteError(`Disallowed playlist URI: ${target.href}`)
	}

	const exp = Math.min(options.exp, upstreamExpiry(target) ?? options.exp)

	if (exp <= Math.floor(Date.now() / 1000)) {
		throw new HlsRewriteError(`Expired playlist URI: ${target.href}`)
	}

	const claims: AirplayClaims = {
		videoId: options.videoId,
		exp,
		name: playlist ? 'media.m3u8' : segmentName(target.pathname),
		upstream: target.href,
	}

	return (options.path ?? airplayPath)(claims, options.sign(claims))
}

function rewriteAttributes(line: string, options: RewriteOptions, playlist: boolean): string {
	const colon = line.indexOf(':')

	if (colon === -1 || !line.includes('URI')) {
		return line
	}

	let hasUri = false

	const parsed = parseAttributes(line.slice(colon + 1))

	if (parsed === null) {
		throw new HlsRewriteError('Unterminated playlist attribute')
	}

	const attributes = parsed.map((attribute) => {
		if (!/^URI\s*=/u.test(attribute.trim())) {
			return attribute
		}

		const uri = URI_ATTRIBUTE.exec(attribute.trim())?.groups?.uri

		if (hasUri || uri === undefined) {
			throw new HlsRewriteError('Duplicate or malformed URI attribute')
		}

		hasUri = true

		return `URI="${rewriteUri(uri, options, playlist)}"`
	})

	return line.slice(0, colon + 1) + attributes.join(',')
}

/** Emit the ordered variants where the first one was; a master without any variant is an error. */
function placeVariants(output: string[], kept: Variant[], iframes: number): string[] {
	const ordered = orderVariants(kept)

	if (iframes + ordered.length === 0) {
		throw new HlsRewriteError('No supported master variant remains')
	}

	const lines = output.filter((line) => line !== VARIANTS)

	lines.splice(
		Math.max(output.indexOf(VARIANTS), 0),
		0,
		...ordered.flatMap((variant) => [variant.tag, variant.uri]),
	)

	return lines
}

/** Rendition reports point to playlists; keys, maps and partial segments point to bytes. */
function rewriteTagLine(line: string, options: RewriteOptions, master: boolean): string {
	return rewriteAttributes(line, options, master || line.startsWith('#EXT-X-RENDITION-REPORT:'))
}

/** Rewrite every receiver fetch, keeping playlist metadata and supported master variants intact. */
export function rewritePlaylist(text: string, options: RewriteOptions): string {
	const master = options.kind === 'master'
	const output: string[] = []
	let pendingVariant: 'keep' | 'drop' | null = null
	let variants = 0
	const kept: Variant[] = []
	let pendingTag = ''

	for (const line of master ? masterLines(text) : text.split('\n')) {
		if (master && line.startsWith('#EXT-X-STREAM-INF:')) {
			pendingVariant = supportsCodecs(line) ? 'keep' : 'drop'

			if (pendingVariant === 'drop') {
				continue
			}
		} else if (master && line.startsWith('#EXT-X-I-FRAME-STREAM-INF:')) {
			if (!supportsCodecs(line)) {
				continue
			}

			variants += 1
		}

		if (line.trim() === '') {
			output.push(line)
		} else if (line.startsWith('#')) {
			const rewritten = rewriteTagLine(line, options, master)

			if (pendingVariant === 'keep' && line.startsWith('#EXT-X-STREAM-INF:')) {
				pendingTag = rewritten
			} else {
				output.push(rewritten)
			}
		} else {
			const pending = pendingVariant
			pendingVariant = null

			if (pending === 'drop') {
				continue
			}

			if (pending === 'keep') {
				kept.push(parseVariant(pendingTag, rewriteUri(line, options, master)))

				output.push(VARIANTS)

				continue
			}

			output.push(rewriteUri(line, options, master))
		}
	}

	return (master ? placeVariants(output, kept, variants) : output).join('\n')
}
