/* Src/invidious/routes/api/v1/search.cr hashtag at UPSTREAM.sha (57cc097). */
import { type } from 'arktype'

import { searchContract } from './search'

export const hashtagContract = type({ '+': 'reject', results: searchContract })
