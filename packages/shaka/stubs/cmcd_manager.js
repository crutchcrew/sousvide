/* Stands in for upstream's lib/util/cmcd_manager.js, which pulls in the third_party/cml-cmcd
 * library. Player always builds a CmcdManager, but it only reports anything once `cmcd.enabled` or
 * a DASH manifest's ClientDataReporting starts a reporter; until then every call is a no-op and
 * URIs pass through unchanged. This is that idle manager. The app never enables CMCD, and YouTube
 * manifests carry no ClientDataReporting. */

goog.provide('shaka.util.CmcdManager')

shaka.util.CmcdManager = class {
	constructor(player, config) {}

	setMediaElement(mediaElement) {}

	configure(config) {}

	setManifestParameters(params) {}

	reset() {}

	onLoad() {}

	setBuffering(buffering) {}

	setLowLatency(lowLatency) {}

	setStartTimeOfLoad(startTimeOfLoad) {}

	applyRequestData(type, request, context = {}) {}

	applyResponseData(type, response, context = {}) {}

	applyTextData(request) {}

	appendSrcData(uri, mimeType) {
		return uri
	}

	appendTextTrackData(uri) {
		return uri
	}
}
