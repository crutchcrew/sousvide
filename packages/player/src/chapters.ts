export interface Chapter {
	title: string
	/** Seconds from the start of the video. */
	start: number
}

/** Index of the chapter playing at `time`, or -1 before the first chapter or without chapters. */
export function currentChapterIndex(chapters: readonly { start: number }[], time: number): number {
	return chapters.findLastIndex((chapter) => chapter.start <= time)
}
