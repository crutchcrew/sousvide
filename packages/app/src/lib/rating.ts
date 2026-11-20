/** What a user thinks of a video: like `1`, dislike `-1`, no action `0`. */
export const RATING_VALUES = [-1, 0, 1] as const

export type Rating = (typeof RATING_VALUES)[number]
