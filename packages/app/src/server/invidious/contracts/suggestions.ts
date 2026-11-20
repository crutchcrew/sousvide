/* Src/invidious/routes/api/v1/search.cr search_suggestions at UPSTREAM.sha (57cc097). */
import { type } from 'arktype'

export const suggestionsContract = type({ '+': 'reject', query: 'string', suggestions: 'string[]' })
