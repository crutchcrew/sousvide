/* Upstream src/invidious/routes/api/v1/authenticated.cr#get_history at UPSTREAM.sha (57cc097):
 * a bare array of video ids, newest first. */
import { type } from 'arktype'

export const authHistoryContract = type('string[]')
