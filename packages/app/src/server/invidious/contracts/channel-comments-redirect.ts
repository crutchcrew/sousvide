/* Src/invidious/routes/api/v1/channels.cr channel_comments_redirect at UPSTREAM.sha (57cc097): a 301 to the community tab, without a body. */
import { type } from 'arktype'

export const channelCommentsRedirectContract = type({
	'+': 'reject',
	status: '301',
	location: /^\/api\/v1\/channels\/[^/?]+\/community(?:\?.*)?$/u,
	body: '""',
})
