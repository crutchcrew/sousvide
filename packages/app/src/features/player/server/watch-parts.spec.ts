import { describe, expect, it } from 'bun:test'

import { userFactory } from '#tests/factories/user'

import { watchPreferences } from './watch-parts'

describe('watchPreferences', () => {
	it('gives an anonymous caller the instance defaults', () => {
		expect(watchPreferences(null)).toMatchObject({
			autoplay: false,
			seekStep: 10,
			keyboardShortcuts: true,
			speed: 1,
			quality: 'auto',
			showDislikes: true,
			sponsorblock: true,
		})
	})

	it('turns off what the instance turned off, whatever the viewer chose', () => {
		const preferences = watchPreferences(userFactory.build(), {
			youtubeDislikesEnabled: false,
			sponsorblockUrl: '',
		})

		expect(preferences).toMatchObject({ showDislikes: false, sponsorblock: false })
	})
})
