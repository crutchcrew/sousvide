/* Stands in for upstream's lib/media/clearkey_webcrypto_decryptor.js, which decrypts ClearKey
 * (`org.w3.clearkey`) content in software where the platform's ClearKey CDM is broken. The app's
 * only DRM is Widevine, so shouldUse() is always false here and nothing builds a decryptor. */

goog.provide('shaka.media.ClearKeyWebCryptoDecryptor')

shaka.media.ClearKeyWebCryptoDecryptor = class {
	constructor() {
		throw new Error('ClearKeyWebCryptoDecryptor is not in this build')
	}

	static shouldUse(drmInfo) {
		return false
	}
}
