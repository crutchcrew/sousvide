import { mock } from 'bun:test'

import type shaka from '@crutchcrew/shaka'

import { shakaVariantFactory, shakaVideoStreamFactory } from '../../tests/factories/shaka-variant'

/** Stands in for Shaka's SimpleAbrManager and lets a test suggest switches. */
export class FakeAbrManager implements shaka.extern.AbrManager {
	public suggest: shaka.extern.AbrManager.SwitchCallback = mock()
	public chooseVariant = mock(() => shakaVariantFactory.build())
	public configure = mock()
	public disable = mock()
	public enable = mock()
	public getBandwidthEstimate = mock(() => 1_000_000)
	public playbackRateChanged = mock()
	public release = mock()
	public segmentDownloaded = mock()
	public setCmsdManager = mock()
	public setMediaElement = mock()
	public setVariants = mock(() => true)
	public stop = mock()
	public trySuggestStreams = mock()

	public init(switchCallback: shaka.extern.AbrManager.SwitchCallback): void {
		this.suggest = switchCallback
	}
}

export const sdVideo = shakaVideoStreamFactory.build({ width: 854, height: 480 })

export const hdVideo = shakaVideoStreamFactory.build({ width: 1280, height: 720 })

export const fullHdVideo = shakaVideoStreamFactory.build({ width: 1920, height: 1080 })

export const sdVariant = shakaVariantFactory.build({ video: sdVideo, bandwidth: 1_100_000 })

export const hdVariant = shakaVariantFactory.build({ video: hdVideo, bandwidth: 2_600_000 })

// A cheaper codec at the larger size: a better picture for less bandwidth than the 720p.
export const fullHdVariant = shakaVariantFactory.build({ video: fullHdVideo, bandwidth: 2_300_000 })
