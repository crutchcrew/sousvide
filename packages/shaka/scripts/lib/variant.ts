// A namespace listed here still ships if a kept file `goog.require`s it
export const EXCLUDE: readonly string[] = [
	'shaka.ui',
	'shaka.offline',
	'shaka.cast',
	'shaka.ads',
	'shaka.queue',
	'shaka.msf',
	// Matroska files (`video/x-matroska`), which upstream's compiled build also leaves out
	'shaka.mkv',
	'shaka.transmuxer.MatroskaTransmuxer',
	'shaka.text.MatroskaTextParser',
	'shaka.util.WebmGenerator',
	// MoQ's LOC container (`moq/loc`), only fed by the excluded `shaka.msf`
	'shaka.transmuxer.LocTransmuxer',
	// Optional text parsers
	'shaka.text.SrtTextParser',
	'shaka.text.SsaTextParser',
	'shaka.text.TtmlTextParser',
	// Mp4TtmlParser requires TtmlTextParser, which would otherwise ship
	'shaka.text.Mp4TtmlParser',
	/* Polyfills for browsers this build can't run in anyway: Shaka itself calls Promise.withResolvers
	 * unpolyfilled (Safari 17.4, Chrome 119, Firefox 121), and each of these installs nothing there.
	 * PatchedMediaKeysApple and PatchedMediaKeysWebkit: prefixed EME (Safari < 12.1, EME v0.1b). Aria:
	 * Firefox < 119. Symbol: `description`, ES2019. TypedArray: indexOf, lastIndexOf, includes.
	 * VideoPlaybackQuality: webkitDroppedFrameCount. ElementClosest: Element.closest and matches
	 * (Chromium < 41, Safari < 9). */
	'shaka.polyfill.PatchedMediaKeysApple',
	'shaka.polyfill.PatchedMediaKeysWebkit',
	'shaka.polyfill.Aria',
	'shaka.polyfill.ElementClosest',
	'shaka.polyfill.Symbol',
	'shaka.polyfill.TypedArray',
	'shaka.polyfill.URLSearchParams',
	'shaka.polyfill.VideoPlaybackQuality',
	'shaka.polyfill.VTTCue',
	// Tags of standalone audio files (FLAC, Ogg, M4A, raw MP3) on the src= path; the app loads MSE
	'shaka.metadata.IlstUtils',
	'shaka.metadata.VorbisUtils',
	'shaka.metadata.Id3V1Utils',
	// Every browser this build runs in has fetch streams, which Shaka prefers over XHR
	'shaka.net.HttpXHRPlugin',
	// WebVTT in MP4 (`wvtt`); YouTube captions reach Shaka as plain WebVTT (`text/vtt`)
	'shaka.text.Mp4VttParser',
	/* Packed audio (raw AC-3, E-AC-3 or MP3 segments) and MP3-only TS. YouTube's HLS renditions are
	 * all MPEG-TS with AVC/HEVC and AAC/AC-3, which TsTransmuxer handles. */
	'shaka.transmuxer.Ac3Transmuxer',
	'shaka.transmuxer.Ec3Transmuxer',
	'shaka.transmuxer.Mp3Transmuxer',
	'shaka.transmuxer.MpegTsTransmuxer',
]

/* Closure ADVANCED renames properties; Rolldown keeps them. Shaka's private members end in `_` by
 * convention and are never part of the exported API, so mangle those. Names listed here stay
 * readable because code outside the bundle reads them by name. */
export const MANGLE_PRIVATES = /_$/u

export const RESERVED_PRIVATES: readonly string[] = [
	// The app's diagnostics and AirPlay source read `player.mediaSourceEngine_.mediaSource_`
	'mediaSourceEngine_',
	'mediaSource_',
	// The app's engine test harness sets `player.video_` in place of attach()
	'video_',
]

/* Upstream files swapped for `stubs/<file>`: kept code requires them, but nothing the app does
 * reaches their behaviour. The build fails if a stub falls behind the file it replaces. */
export const STUBS = {
	// CMCD reporting, off unless configured; drops the cml-cmcd library with it
	'shaka.util.CmcdManager': 'cmcd_manager.js',
	// Only built for a player given a video container; captions show as native text tracks
	'shaka.text.UITextDisplayer': 'ui_text_displayer.js',
	// Only built when accessibility.speechToText is enabled
	'shaka.text.SpeechToText': 'speech_to_text.js',
	// Software ClearKey decryption; the app's only DRM is Widevine
	'shaka.media.ClearKeyWebCryptoDecryptor': 'clearkey_webcrypto_decryptor.js',
	// LCEVC needs the external LCEVCdec library, which the app never loads
	'shaka.lcevc.Dec': 'lcevc_dec.js',
} satisfies Record<string, string>

export const DEFINES = {
	COMPILED: 'true',
	'goog.DEBUG': 'false',
	'goog.asserts.ENABLE_ASSERTS': 'false',
	'shaka.log.MAX_LOG_LEVEL': '0',
} satisfies Record<string, string>
