/* Stands in for upstream's lib/lcevc/lcevc_dec.js. LCEVC enhancement layers decode with the external
 * LCEVCdec library, which the app never loads, so upstream's isStreamSupported() is false there too;
 * and Player only builds a Dec for a supported dual-track stream or when `lcevc.enabled` is set,
 * which the app never does. */

goog.provide('shaka.lcevc.Dec')

shaka.lcevc.Dec = class {
	constructor(media, canvas, lcevcConfig, isDualTrack) {
		throw new Error('LCEVC is not in this build: leave lcevc.enabled off')
	}

	static isStreamSupported(stream) {
		return false
	}
}
