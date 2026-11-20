/* Src/invidious/routes/api/v1/feeds.cr trending at UPSTREAM.sha (57cc097): a bare array of videos. */
import { searchVideoContract } from './search'

export const trendingContract = searchVideoContract.array()
