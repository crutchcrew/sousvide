import type shaka from '@crutchcrew/shaka'
import { faker } from '@faker-js/faker'
import { Factory } from 'fishery'

export const shakaVideoStreamFactory = Factory.define<shaka.extern.Stream>(({ sequence }) => ({
	id: sequence,
	type: 'video',
	mimeType: 'video/webm',
	codecs: 'vp09.00.40.08',
	width: 1280,
	height: 720,
	frameRate: 30,
	bandwidth: faker.number.int({ min: 100_000, max: 5_000_000 }),
	accessibilityPurpose: null,
	audioSamplingRate: null,
	baseOriginalId: null,
	channelsCount: null,
	closedCaptions: null,
	createSegmentIndex: async () => {
		await Promise.resolve()
	},
	dependencyStream: null,
	drmInfos: [],
	emsgSchemeIdUris: null,
	encrypted: false,
	external: false,
	fastSwitching: false,
	forced: false,
	fullMimeTypes: new Set<string>(),
	groupId: null,
	isAudioMuxedInVideo: false,
	isIframe: false,
	keyIds: new Set<string>(),
	label: null,
	language: 'und',
	originalId: null,
	originalLanguage: null,
	preselection: null,
	primary: false,
	roles: [],
	segmentIndex: null,
	spatialAudio: false,
	supplementalCodecs: '',
	trickModeVideo: null,
}))

export const shakaVariantFactory = Factory.define<shaka.extern.Variant>(({ sequence }) => ({
	id: sequence,
	bandwidth: faker.number.int({ min: 100_000, max: 5_000_000 }),
	allowedByApplication: true,
	allowedByKeySystem: true,
	audio: null,
	video: null,
	decodingInfos: [],
	disabledUntilTime: 0,
	language: 'en',
	primary: false,
}))
