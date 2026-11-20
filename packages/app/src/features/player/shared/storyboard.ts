/**
 * One level of a video's storyboard (the grid of preview frames YouTube cuts the video into), as the
 * watch page hands it to the player. It carries no upstream URL: the sheets load from
 * `/player/<id>/storyboard/<sheet>`, which builds the real URL on the server.
 */
export interface PlayerStoryboard {
	/** One frame's size in pixels. */
	width: number
	height: number
	/** Frames per sheet, across and down. */
	columns: number
	rows: number
	/** Frames in the whole video. */
	count: number
	/** Milliseconds of video between two frames. */
	interval: number
	/** Sheets the video has, indexed from 0. */
	sheets: number
}
