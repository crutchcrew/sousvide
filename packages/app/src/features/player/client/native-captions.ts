import type { TranscriptCue } from '@sousvide/player/transcript'
import type { Attachment } from 'svelte/attachments'

import { captionSpans } from './captions'

/** What the attachment reads of `PlayerState`. */
export interface NativeCaptionSource {
	/** The cues the browser draws: the shown track's while it presents the video outside the page, else none. */
	readonly nativeCaptionCues: readonly TranscriptCue[]
}

/** A text track can't be taken off a video again, so each video gets one, made on first use. */
const tracks = new WeakMap<HTMLVideoElement, TextTrack>()

/**
 * Whether the browser presents the video outside the page: iPhone's native fullscreen, or WebKit's
 * picture-in-picture. Nothing of the page is drawn there, the caption overlay included. Chrome's
 * picture-in-picture window draws no captions at all, so there the overlay stays on the page.
 */
export function isPresentedNatively(video: HTMLVideoElement): boolean {
	return (
		('webkitDisplayingFullscreen' in video && video.webkitDisplayingFullscreen === true) ||
		('webkitPresentationMode' in video && video.webkitPresentationMode !== 'inline')
	)
}

/** `line` as WebVTT cue text, which reads `<` as the start of a tag and `&` as the start of an entity. */
function cueText(line: string): string {
	return line.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
}

/**
 * Hands the captions to the browser while it presents the video outside the page, through a text
 * track of the `<video>` that is showing only then: the page's overlay and the browser never draw
 * at once. The cues are the overlay's lines (`captionSpans`). Attach it to the video.
 */
export function nativeCaptions(player: NativeCaptionSource): Attachment<HTMLVideoElement> {
	return (video) => {
		const spans = captionSpans(player.nativeCaptionCues)

		if (spans.length === 0) {
			// oxlint-disable-next-line unicorn/no-useless-undefined
			return undefined
		}

		const track = tracks.get(video) ?? video.addTextTrack('captions')

		const cues = spans.map(
			({ start, end, lines }) =>
				new VTTCue(start, end, lines.map((line) => cueText(line)).join('\n')),
		)

		tracks.set(video, track)

		for (const cue of cues) {
			track.addCue(cue)
		}

		track.mode = 'showing'

		return () => {
			for (const cue of cues) {
				track.removeCue(cue)
			}

			track.mode = 'disabled'
		}
	}
}
