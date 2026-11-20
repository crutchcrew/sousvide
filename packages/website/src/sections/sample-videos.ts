/*
 * The placeholder videos the landing page draws: the product shot's home feed and the feed card's
 * mini-feed. Kept in one place so each thumbnail stays paired with its duration, title and channel.
 * The titles and channels name no real video or channel.
 */
export interface SampleVideo {
	/** The thumbnail, `assets/shot/<n>.svg`, drawn by the `.ph-<n>` class. */
	n: number
	duration: string
	title: string
	channel: string
	initials: string
	views: string
	age: string
	/** Partly watched: the card shows the watched line. */
	watched?: boolean
}

export const sampleVideos: SampleVideo[] = [
	{
		n: 1,
		duration: '20:00',
		title: 'A quiet afternoon in the kitchen',
		channel: 'Catalog Kitchen',
		initials: 'CK',
		views: '123K',
		age: '3d ago',
		watched: true,
	},
	{
		n: 2,
		duration: '12:41',
		title: 'Walking the old rail line',
		channel: 'Field Notes',
		initials: 'FN',
		views: '48K',
		age: '1w ago',
		watched: true,
	},
	{
		n: 3,
		duration: '34:08',
		title: 'Restoring a 1960s radio, part\u00A02',
		channel: 'Workbench Hours',
		initials: 'WH',
		views: '210K',
		age: '2w ago',
	},
	{
		n: 4,
		duration: '8:55',
		title: 'How bread actually rises',
		channel: 'Catalog Kitchen',
		initials: 'CK',
		views: '96K',
		age: '3w ago',
	},
	{
		n: 5,
		duration: '1:02:17',
		title: 'Night train across the plains',
		channel: 'Field Notes',
		initials: 'FN',
		views: '31K',
		age: '1mo ago',
	},
	{
		n: 6,
		duration: '15:30',
		title: 'Tiny garden, big harvest',
		channel: 'Green Corner',
		initials: 'GC',
		views: '64K',
		age: '1mo ago',
	},
]
