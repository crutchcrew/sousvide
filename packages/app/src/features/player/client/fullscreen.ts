export interface FullscreenSupport {
	/** `document.fullscreenEnabled`: false on iPhone, where WebKit has no Fullscreen API for elements. */
	fullscreenEnabled: boolean
	/** The video can go into Apple's native fullscreen (`webkitSupportsFullscreen`). */
	nativeSupported: boolean
	/** A home-screen web app (`display-mode: standalone`): no browser toolbars are left to hide. */
	standalone: boolean
}

export interface FullscreenChoice {
	/**
	 * What the fullscreen button, `f` and a double tap give. `api` fullscreens the player root, `in-page` fills the
	 * viewport with the root and keeps the controls, `native` hands the video to Apple's player, which hides the
	 * custom controls.
	 */
	kind: 'api' | 'in-page' | 'native'
	/** The other mode the settings menu offers as a row, if there is one. */
	row: 'native' | 'in-page' | null
}

/**
 * Which fullscreen an environment gets, decided by what it supports rather than by its user agent. Without the
 * Fullscreen API the in-page mode can't hide Safari's address bar and toolbar in a browser tab, so there the
 * native player is the default and the in-page mode is a row; a standalone web app has no chrome, so there the
 * in-page mode, which keeps the controls, is the default.
 */
export function chooseFullscreen({
	fullscreenEnabled,
	nativeSupported,
	standalone,
}: FullscreenSupport): FullscreenChoice {
	if (fullscreenEnabled) {
		return { kind: 'api', row: null }
	}

	if (!nativeSupported) {
		return { kind: 'in-page', row: null }
	}

	return standalone ? { kind: 'in-page', row: 'native' } : { kind: 'native', row: 'in-page' }
}
