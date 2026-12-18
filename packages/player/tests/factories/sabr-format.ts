import { faker } from '@faker-js/faker'
import { Factory } from 'fishery'
import type { SabrFormat } from 'googlevideo/shared-types'

export const sabrFormatFactory = Factory.define<SabrFormat>(() => ({
	itag: faker.number.int({ min: 100, max: 999 }),
	lastModified: '1',
	bitrate: 100_000,
	approxDurationMs: 60_000,
	isHdr: false,
	hasAudio: false,
	hasVideo: false,
	hasText: false,
	codecCode: '',
}))
