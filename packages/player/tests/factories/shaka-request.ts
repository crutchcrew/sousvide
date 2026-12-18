import type shaka from '@crutchcrew/shaka'
import { faker } from '@faker-js/faker'
import { Factory } from 'fishery'

/** A media segment request as Shaka's networking engine sends it (its default retry parameters). */
export const shakaRequestFactory = Factory.define<shaka.extern.Request>(({ sequence }) => ({
	uris: [`/player/proxy/videoplayback?sq=${sequence}&__host=${faker.internet.domainName()}`],
	method: 'GET',
	headers: {},
	body: null,
	allowCrossSiteCredentials: false,
	attempt: 0,
	retryParameters: {
		maxAttempts: 2,
		baseDelay: 1000,
		backoffFactor: 2,
		fuzzFactor: 0.5,
		timeout: 30_000,
		stallTimeout: 5000,
		connectionTimeout: 10_000,
	},
	licenseRequestType: null,
	sessionId: null,
	drmInfo: null,
	initData: null,
	initDataType: null,
	streamDataCallback: null,
}))
