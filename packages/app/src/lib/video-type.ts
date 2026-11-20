/**
 * - `vod`: a finished live stream.
 * - `station`: a 24/7 music stream. Only listings mark it; the player reports it as a `livestream`.
 */
export const VIDEO_TYPES = ['video', 'short', 'livestream', 'vod', 'station'] as const

export type VideoType = (typeof VIDEO_TYPES)[number]
