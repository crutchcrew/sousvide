import * as v from 'valibot'

/* The parts of the bundle's `shaka` namespace the smoke tests call, typed by hand: the bundle's own
 * index.d.ts is build output, and it leaves out internals such as SegmentPrefetch. */

export interface AbortableOperation {
	abort: () => Promise<void>
}

export interface ShakaError {
	code: number
}

export interface NetworkRequest {
	uris: string[]
}

export interface NetworkResponse {
	uri: string
	originalUri: string
	data: ArrayBuffer
	headers: Record<string, string>
	status: number
	originalRequest: NetworkRequest
}

interface AbortableOperationClass {
	new (promise: Promise<never>, onAbort: () => Promise<void>): AbortableOperation
	completed: (response: NetworkResponse) => AbortableOperation
	failed: (error: ShakaError) => AbortableOperation
}

interface ShakaErrorClass {
	new (severity: number, category: number, code: number): ShakaError
	Severity: { RECOVERABLE: number }
	Category: { NETWORK: number }
	Code: { BAD_HTTP_STATUS: number }
}

export interface SegmentReference {
	startTime: number
	endTime: number
	getUris: () => [string, ...string[]]
}

export interface InitSegmentReference {
	getUris: () => string[]
}

type SegmentReferenceArgs = [
	startTime: number,
	endTime: number,
	getUris: () => string[],
	startByte: number,
	endByte: number | null,
	initSegmentReference: InitSegmentReference | null,
	timestampOffset: number,
	appendWindowStart: number,
	appendWindowEnd: number,
]

/** What SegmentPrefetch reads of a stream: an empty `segmentIndex` serves init segments. */
export interface PrefetchStream {
	type: string
	id: number
	segmentIndex: {
		getIteratorForTime?: (time: number) => { next: () => { value: SegmentReference | null } }
	}
}

export interface SegmentPrefetch {
	prefetchInitSegment: (reference: InitSegmentReference) => Promise<void>
	prefetchSegmentsByTime: (time: number) => Promise<void>
	getPrefetchedSegment: (
		reference: InitSegmentReference | SegmentReference,
	) => AbortableOperation | null
}

type SegmentPrefetchArgs = [
	prefetchLimit: number,
	stream: PrefetchStream,
	fetchDispatcher: () => AbortableOperation,
	reverse: boolean,
]

export interface DrmInfo {
	keySystem: string
	keyIds: Set<string>
}

/** A stream of a parsed manifest; `segmentIndex` is set once `createSegmentIndex()` resolves. */
export interface Stream {
	originalId: string | null
	codecs: string
	height?: number
	language: string
	mimeType: string
	drmInfos: DrmInfo[]
	createSegmentIndex: () => Promise<void>
	segmentIndex: Iterable<SegmentReference>
}

export interface Variant {
	video: Stream
	audio: Stream
}

export interface Manifest {
	variants: Variant[]
	textStreams: Stream[]
	presentationTimeline: { getDuration: () => number }
}

interface NetworkingConfiguration {
	forceHTTPS: boolean
}

interface ManifestConfiguration {
	disableAudio: boolean
}

interface PlayerConfiguration {
	networking: NetworkingConfiguration
	manifest: ManifestConfiguration
}

export interface NetworkingEngine {
	configure: (config: NetworkingConfiguration) => void
}

/** The networking engine, or a callback, of the PlayerInterface the parsers call back into. */
export type PlayerInterfaceMember =
	| NetworkingEngine
	| (() => boolean)
	| (() => number)
	| (() => Promise<void>)
	| (() => void)

export type PlayerInterface = Record<string, PlayerInterfaceMember>

interface ManifestParser {
	configure: (config: ManifestConfiguration) => void
	start: (uri: string, playerInterface: PlayerInterface) => Promise<Manifest>
	stop: () => Promise<void>
}

export type ManifestParserClass = new () => ManifestParser

interface NetworkingEngineClass {
	new (): NetworkingEngine
	registerScheme: (
		scheme: string,
		plugin: (uri: string, request: NetworkRequest) => AbortableOperation,
		priority: number,
	) => void
	PluginPriority: { APPLICATION: number }
}

export interface TransmuxStream {
	id: number
	codecs: string
	channelsCount: number
	audioSamplingRate: number
	language: string
}

export interface TransmuxReference {
	discontinuitySequence: number
	startTime: number
	endTime: number
	uris: string[]
	getUris: () => string[]
}

interface TransmuxerOutput {
	data: Uint8Array
	init: Uint8Array
}

type TransmuxArgs = [
	data: Uint8Array,
	stream: TransmuxStream,
	reference: TransmuxReference,
	duration: number,
	contentType: string,
]

interface Transmuxer {
	transmux: (...args: TransmuxArgs) => Promise<TransmuxerOutput>
	destroy: () => void
}

interface Player {
	destroy: () => Promise<void>
}

export interface Shaka {
	Player: new () => Player
	polyfill: { installAll: () => void }
	media: {
		MediaSourceEngine: abstract new (...args: never[]) => object
		SegmentPrefetch: new (...args: SegmentPrefetchArgs) => SegmentPrefetch
		InitSegmentReference: new (
			getUris: () => string[],
			startByte: number,
			endByte: number | null,
		) => InitSegmentReference
		SegmentReference: new (...args: SegmentReferenceArgs) => SegmentReference
	}
	util: {
		AbortableOperation: AbortableOperationClass
		Error: ShakaErrorClass
		PlayerConfiguration: { createDefault: () => PlayerConfiguration }
	}
	net: { NetworkingEngine: NetworkingEngineClass }
	dash: { DashParser: ManifestParserClass }
	hls: { HlsParser: ManifestParserClass }
	transmuxer: { TsTransmuxer: new (mimeType: string) => Transmuxer }
}

/** A namespace, class or enum read by name, as `node?.[key]` reads it. */
export interface Members {
	readonly [name: string]: Members | undefined
}

const OBJECT = v.looseObject({})

/* The smoke tests check every member they use and report the missing ones together, so parsing only
 * establishes that the export is an object; the types above are the contract those checks verify. */
export const BundleModule = v.object({
	default: v.custom<Shaka>((input) => v.is(OBJECT, input)),
})

export const BundleMembers = v.custom<Members>((input) => v.is(OBJECT, input))
