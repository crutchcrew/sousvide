import { type } from 'arktype'

export const thumbnail = type({ '+': 'reject', url: 'string', width: 'number', height: 'number' })

export const videoThumbnail = type({
	'+': 'reject',
	quality: 'string',
	url: 'string',
	width: 'number',
	height: 'number',
})
