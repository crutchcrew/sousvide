import type Shaka from '@crutchcrew/shaka'
import { faker } from '@faker-js/faker'
import { Factory } from 'fishery'

export const playerTrackFactory = Factory.define<Shaka.extern.Track>(() => ({
	id: faker.number.int({ min: 1, max: 1000 }),
	active: true,
	type: 'variant',
	bandwidth: faker.number.int({ min: 100_000, max: 5_000_000 }),
	language: 'en',
	primary: false,
	roles: [],
	forced: false,
	spatialAudio: false,
	height: 720,
	frameRate: 30,
	accessibilityPurpose: null,
	audioBandwidth: null,
	audioCodec: null,
	audioGroupId: null,
	audioId: null,
	audioLanguage: null,
	audioMimeType: null,
	audioRoles: null,
	audioSamplingRate: null,
	channelsCount: null,
	codecs: null,
	colorGamut: null,
	hdr: null,
	kind: null,
	label: null,
	mimeType: null,
	originalAudioId: null,
	originalImageId: null,
	originalLanguage: null,
	originalTextId: null,
	originalVideoId: null,
	pixelAspectRatio: null,
	tilesLayout: null,
	videoBandwidth: null,
	videoCodec: null,
	videoId: null,
	videoLabel: null,
	videoLanguage: null,
	videoLayout: null,
	videoMimeType: null,
	videoRoles: null,
	width: null,
}))

/* A 16:9 ladder from 144p to 2160p, playing the 480p: what the viewing-cap specs restrict. */
export const wideTracks = [144, 360, 480, 720, 1080, 2160].map((height) =>
	playerTrackFactory.build({ width: (height * 16) / 9, height, active: height === 480 }),
)
