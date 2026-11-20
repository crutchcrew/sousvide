import { YTNodes } from 'youtubei.js'

export function lockupVerified(node: YTNodes.LockupView): boolean {
	const rows = node.metadata?.metadata?.metadata_rows ?? []

	const badgeVerified = rows.some((row) =>
		row.badges.some((badge) => /VERIFIED/u.test(badge.style)),
	)

	const parts = rows.flatMap((row) => row.metadata_parts ?? [])

	/* Youtubei.js retains attributed-text verification icons on TextRun attachments. */
	return (
		badgeVerified ||
		parts.some((part) =>
			(part.text?.runs ?? []).some(
				(run) =>
					'attachment' in run && /CHECK_CIRCLE|VERIFIED/u.test(JSON.stringify(run.attachment)),
			),
		)
	)
}

export function lockupLength(node: YTNodes.LockupView): string {
	const image = node.content_image

	const thumbnail =
		image instanceof YTNodes.CollectionThumbnailView ? image.primary_thumbnail : image

	const overlays = thumbnail?.overlays ?? []
	const badges = overlays.flatMap((overlay) => ('badges' in overlay ? overlay.badges : []))

	return badges.find((badge) => /^\d+(?::\d{2}){1,2}$/u.test(badge.text))?.text ?? ''
}
