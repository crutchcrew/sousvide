/* Upstream src/invidious/routes/api/v1/authenticated.cr#get_subscriptions at UPSTREAM.sha (57cc097). */
import { type } from 'arktype'

export const subscriptionsContract = type({
	'+': 'reject',
	author: 'string',
	authorId: 'string',
}).array()
