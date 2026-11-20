/* Stands in for upstream's lib/text/speech_to_text.js. Player only builds a SpeechToText when
 * `accessibility.speechToText.enabled` is set, which the app never does; every other use is behind
 * `if (this.speechToText_)`. */

goog.provide('shaka.text.SpeechToText')

shaka.text.SpeechToText = class {
	constructor(player) {
		throw new Error('SpeechToText is not in this build: leave accessibility.speechToText off')
	}
}
