import { defineStories } from '../../stories/define-stories'
import ListRowExample from './list-row.example.astro'

const { meta, story } = defineStories(ListRowExample)

export default meta

export const LeadingAndTrailingSlots = story({
	title: 'Leading and trailing slots',
	description:
		'Leading content and trailing actions stay beside content that can truncate; an unavailable row is dimmed.',
	args: {
		rows: [
			{
				title: 'Catalog Kitchen',
				description: 'New recipes every week',
				avatar: { size: 'sm', name: 'Catalog Kitchen' },
				action: 'Remove',
			},
			{
				title: 'A long title that should truncate while the action remains reachable',
				checkbox: { 'aria-label': 'Select video' },
				action: 'More',
			},
			{ title: 'Video unavailable', tone: 'dimmed', action: 'Remove' },
		],
	},
})
