/* Stands in for upstream's lib/text/ui_text_displayer.js. Player's default text display factory only
 * builds a UITextDisplayer when a video container was given (`new shaka.Player(video, container)` or
 * setVideoContainer()); otherwise it uses NativeTextDisplayer. The app passes no container, and its
 * captions show as native text tracks. */

goog.provide('shaka.text.UITextDisplayer')

shaka.text.UITextDisplayer = class {
	constructor(player) {
		throw new Error(
			'UITextDisplayer is not in this build: do not give the player a video container',
		)
	}
}
