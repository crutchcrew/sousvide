/* DASH and HLS manifests parsed with the bundle's own parsers, the code the build's mangling,
 * enum inlining and namespace bindings rewrite most. Requests are answered from memory. */

import { Buffer } from 'node:buffer'

import { invariant } from '@crutchcrew/invariant'

import type {
	Manifest,
	ManifestParserClass,
	NetworkRequest,
	PlayerInterface,
	SegmentReference,
	Shaka,
	Stream,
} from './lib/shaka-api.ts'

const PSSH = 'AAAANHBzc2gAAAAA7e+LqXnWSs6jyCfc1R0h7QAAABQIARIQnrQFDeRLSAKTLifXUIPiZg=='

// Two periods to combine: AVC and VP9 video, AAC and Opus audio, a WebVTT sidecar, Widevine
const MPD = `<?xml version="1.0"?>
<MPD xmlns="urn:mpeg:dash:schema:mpd:2011" xmlns:cenc="urn:mpeg:cenc:2013" type="static"
  mediaPresentationDuration="PT20S" minBufferTime="PT2S" profiles="urn:mpeg:dash:profile:isoff-on-demand:2011">
 <BaseURL>https://example.com/dash/</BaseURL>
 <Period id="p0" duration="PT10S">
  <AdaptationSet id="1" contentType="video" mimeType="video/mp4">
   <Role schemeIdUri="urn:mpeg:dash:role:2011" value="main"/>
   <ContentProtection schemeIdUri="urn:mpeg:dash:mp4protection:2011" value="cenc"
     cenc:default_KID="9eb4050d-e44b-4802-932e-27d75083e266"/>
   <ContentProtection schemeIdUri="urn:uuid:edef8ba9-79d6-4ace-a3c8-27dcd51d21ed">
    <cenc:pssh>${PSSH}</cenc:pssh>
   </ContentProtection>
   <SegmentTemplate timescale="1000" initialization="v-$RepresentationID$-init.mp4"
     media="v-$RepresentationID$-$Time$.m4s">
    <SegmentTimeline><S t="0" d="2000" r="4"/></SegmentTimeline>
   </SegmentTemplate>
   <Representation id="137" bandwidth="4000000" codecs="avc1.640028" width="1920" height="1080"/>
   <Representation id="136" bandwidth="1500000" codecs="avc1.4d401f" width="1280" height="720"/>
  </AdaptationSet>
  <AdaptationSet id="2" contentType="video" mimeType="video/webm">
   <SegmentTemplate timescale="1" duration="2" startNumber="1"
     initialization="w-$RepresentationID$-init.webm" media="w-$RepresentationID$-$Number$.webm"/>
   <Representation id="248" bandwidth="3000000" codecs="vp9" width="1920" height="1080"/>
  </AdaptationSet>
  <AdaptationSet id="3" contentType="audio" mimeType="audio/mp4" lang="en">
   <SegmentTemplate timescale="48000" initialization="a-init.mp4" media="a-$Number$.m4s" duration="96000"/>
   <Representation id="140" bandwidth="128000" codecs="mp4a.40.2" audioSamplingRate="48000"/>
  </AdaptationSet>
  <AdaptationSet id="4" contentType="audio" mimeType="audio/webm" lang="fr">
   <SegmentTemplate timescale="1000" initialization="o-init.webm" media="o-$Number$.webm" duration="2000"/>
   <Representation id="251" bandwidth="160000" codecs="opus" audioSamplingRate="48000"/>
  </AdaptationSet>
  <AdaptationSet id="5" contentType="text" mimeType="text/vtt" lang="en">
   <Representation id="en" bandwidth="256"><BaseURL>https://example.com/en.vtt</BaseURL></Representation>
  </AdaptationSet>
 </Period>
 <Period id="p1" duration="PT10S">
  <AdaptationSet id="1" contentType="video" mimeType="video/mp4">
   <SegmentTemplate timescale="1000" initialization="v2-$RepresentationID$-init.mp4"
     media="v2-$RepresentationID$-$Number$.m4s" duration="2000"/>
   <Representation id="137" bandwidth="4000000" codecs="avc1.640028" width="1920" height="1080"/>
   <Representation id="136" bandwidth="1500000" codecs="avc1.4d401f" width="1280" height="720"/>
  </AdaptationSet>
  <AdaptationSet id="3" contentType="audio" mimeType="audio/mp4" lang="en">
   <SegmentTemplate timescale="48000" initialization="a2-init.mp4" media="a2-$Number$.m4s" duration="96000"/>
   <Representation id="140" bandwidth="128000" codecs="mp4a.40.2" audioSamplingRate="48000"/>
  </AdaptationSet>
  <AdaptationSet id="5" contentType="text" mimeType="text/vtt" lang="en">
   <Representation id="en" bandwidth="256"><BaseURL>https://example.com/en2.vtt</BaseURL></Representation>
  </AdaptationSet>
 </Period>
</MPD>`

function dataUri(mime: string, text: string): string {
	return `data:${mime};base64,${Buffer.from(text).toString('base64')}`
}

function playlist(lines: string[]): string {
	return dataUri(
		'application/x-mpegurl',
		['#EXTM3U', '#EXT-X-PLAYLIST-TYPE:VOD', ...lines].join('\n'),
	)
}

function tsMedia(name: string): string {
	return playlist([
		'#EXT-X-TARGETDURATION:4',
		...[0, 1, 2, 3].flatMap((i) => ['#EXTINF:4.0,', `https://example.com/${name}/${i}.ts`]),
		'#EXT-X-ENDLIST',
	])
}

function ignore(): void {
	// A PlayerInterface callback the parsed manifest doesn't depend on
}

// TS variants with an audio group and WebVTT subtitles, as YouTube's HLS has
const HLS = dataUri(
	'application/x-mpegurl',
	[
		'#EXTM3U',
		`#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="aac",LANGUAGE="en",NAME="English",DEFAULT=YES,URI="${tsMedia('audio')}"`,
		`#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="subs",LANGUAGE="en",NAME="English",URI="${playlist([
			'#EXT-X-TARGETDURATION:16',
			'#EXTINF:16.0,',
			'https://example.com/en.vtt',
			'#EXT-X-ENDLIST',
		])}"`,
		'#EXT-X-STREAM-INF:BANDWIDTH=4500000,CODECS="avc1.640028,mp4a.40.2",RESOLUTION=1920x1080,AUDIO="aac",SUBTITLES="subs"',
		tsMedia('v1080'),
		'#EXT-X-STREAM-INF:BANDWIDTH=1800000,CODECS="avc1.4d401f,mp4a.40.2",RESOLUTION=1280x720,AUDIO="aac",SUBTITLES="subs"',
		tsMedia('v720'),
	].join('\n'),
)

/** `[start, end, first uri]` of each of a stream's segments. */
async function segments(stream: Stream): Promise<[number, number, string][]> {
	await stream.createSegmentIndex()

	return Array.from(stream.segmentIndex, (ref: SegmentReference): [number, number, string] => [
		ref.startTime,
		ref.endTime,
		ref.getUris()[0],
	])
}

interface ManifestSource {
	shaka: Shaka
	Parser: ManifestParserClass
	uri: string
}

/** Parses `uri` and hands the manifest to `inspect` while the parser still runs: HLS loads media
 * playlists lazily. */
async function parse(
	{ shaka, Parser, uri }: ManifestSource,
	inspect: (manifest: Manifest) => Promise<void>,
): Promise<void> {
	const config = shaka.util.PlayerConfiguration.createDefault()
	const networkingEngine = new shaka.net.NetworkingEngine()
	networkingEngine.configure(config.networking)

	const known: PlayerInterface = {
		networkingEngine,
		filter: async (): Promise<void> => {
			// Keeps every variant
		},
		isLowLatencyMode: () => false,
		isAutoLowLatencyMode: () => false,
		getBandwidthEstimate: () => 2e6,
	}

	const playerInterface = new Proxy(known, {
		get: (target, key: string) => (key in target ? target[key] : ignore),
	})

	const parser = new Parser()
	parser.configure(config.manifest)

	try {
		await inspect(await parser.start(uri, playerInterface))
	} finally {
		await parser.stop()
	}
}

export async function checkManifests(shaka: Shaka): Promise<string[]> {
	const failures: string[] = []

	function check(ok: boolean, what: string): void {
		if (!ok) {
			failures.push(what)
		}
	}

	for (const scheme of ['http', 'https']) {
		shaka.net.NetworkingEngine.registerScheme(
			scheme,
			(uri: string, request: NetworkRequest) =>
				shaka.util.AbortableOperation.completed({
					uri,
					originalUri: uri,
					data: new ArrayBuffer(0),
					headers: {},
					status: 200,
					originalRequest: request,
				}),
			shaka.net.NetworkingEngine.PluginPriority.APPLICATION,
		)
	}

	const dashSource = {
		shaka,
		Parser: shaka.dash.DashParser,
		uri: dataUri('application/dash+xml', MPD),
	}

	await parse(dashSource, async (dash) => {
		check(dash.variants.length === 6, `DASH: ${dash.variants.length} variants, not 6`)
		check(dash.presentationTimeline.getDuration() === 20, 'DASH: duration is not 20 s')

		const hd = dash.variants.find(
			(variant) => variant.video.originalId === '137' && variant.audio.language === 'en',
		)

		invariant(hd, 'DASH: no 1080p English variant')
		check(
			hd.video.drmInfos.some(
				(d) =>
					d.keySystem === 'com.widevine.alpha' && d.keyIds.has('9eb4050de44b4802932e27d75083e266'),
			),
			'DASH: Widevine key ID lost',
		)
		const hdSegments = await segments(hd.video)
		check(
			JSON.stringify([hdSegments[0], hdSegments[5]]) ===
				JSON.stringify([
					[0, 2, 'https://example.com/dash/v-137-0.m4s'],
					[10, 12, 'https://example.com/dash/v2-137-1.m4s'],
				]),
			`DASH: wrong 1080p segments ${JSON.stringify(hdSegments.slice(0, 6))}`,
		)
		// The second period has no VP9, so the combiner continues it with the matching AVC
		const vp9 = dash.variants.find((variant) => variant.video.codecs === 'vp9')
		invariant(vp9, 'DASH: no VP9 variant')
		const vp9Segments = await segments(vp9.video)
		const vp9Files = vp9Segments.map((segment) => segment[2].split('/').pop())

		const vp9Expected = [
			...[1, 2, 3, 4, 5].map((n) => `w-248-${n}.webm`),
			...[1, 2, 3, 4, 5].map((n) => `v2-137-${n}.m4s`),
		]

		check(
			JSON.stringify(vp9Files) === JSON.stringify(vp9Expected),
			`DASH: wrong VP9 segments ${JSON.stringify(vp9Segments)}`,
		)
		const [text] = dash.textStreams
		invariant(text, 'DASH: no text stream')
		check(text.mimeType === 'text/vtt', 'DASH: WebVTT text stream missing')
		const textSegments = await segments(text)
		check(textSegments.length === 2, 'DASH: WebVTT sidecars not combined across periods')
	})

	await parse({ shaka, Parser: shaka.hls.HlsParser, uri: HLS }, async (hls) => {
		check(hls.variants.length === 2, `HLS: ${hls.variants.length} variants, not 2`)
		const big = hls.variants.find((variant) => variant.video.height === 1080)
		invariant(big, 'HLS: no 1080p variant')
		const bigSegments = await segments(big.video)
		check(
			JSON.stringify(bigSegments[1]) === JSON.stringify([4, 8, 'https://example.com/v1080/1.ts']),
			`HLS: wrong 1080p segments ${JSON.stringify(bigSegments.slice(0, 2))}`,
		)
		check(
			hls.textStreams.some((t) => t.mimeType === 'text/vtt'),
			'HLS: WebVTT subtitles missing',
		)
		// Known once the variant's media playlists are loaded, which HLS does lazily
		const audioSegments = await segments(big.audio)
		check(audioSegments.length === 4, 'HLS: audio rendition lost segments')
		check(
			hls.presentationTimeline.getDuration() === 16,
			`HLS: duration is ${hls.presentationTimeline.getDuration()}, not 16 s`,
		)
	})

	return failures
}
