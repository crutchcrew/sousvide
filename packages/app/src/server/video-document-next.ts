import { Parser, YTNodes } from 'youtubei.js'

import type {
	JsonObject,
	JsonValue,
	RawText,
	RecommendedVideo,
	VideoDocument,
} from './video-document-types'
import { parseLockup, parseRelativeDate } from './youtube'

/* The only runtime type checks on raw /next JSON, kept here so each is a narrowing guard. */
function isString(value: JsonValue | undefined): value is string {
	// oxlint-disable-next-line anti-slop/no-runtime-typeof -- Raw /next JSON boundary: the guard narrows the scalar.
	return typeof value === 'string'
}

function isContainer(value: JsonValue | undefined): value is JsonObject | JsonValue[] {
	// oxlint-disable-next-line anti-slop/no-runtime-typeof -- Raw /next JSON boundary: the guard narrows objects and arrays.
	return value !== null && value !== undefined && typeof value === 'object'
}

export function rawText(value: RawText | undefined): string {
	return value?.simpleText ?? value?.runs?.map((run) => run.text).join('') ?? ''
}

export function object(value: JsonValue | undefined): JsonObject {
	return isContainer(value) && !Array.isArray(value) ? value : {}
}

export function text(value: JsonValue | undefined): string {
	if (isString(value)) {
		return value
	}

	const node = object(value)

	if (isString(node.simpleText)) {
		return node.simpleText
	}

	if (isString(node.content)) {
		return node.content
	}

	return Array.isArray(node.runs) ? node.runs.map((run) => text(object(run).text)).join('') : ''
}

/** Walk raw /next JSON once; entity updates and renderers can occur in several containers. */
export function findNodes(root: JsonObject, key: string): JsonObject[] {
	const found: JsonObject[] = []

	function visit(value: JsonValue | undefined): void {
		if (!isContainer(value)) {
			return
		}

		if (Array.isArray(value)) {
			for (const child of value) {
				visit(child)
			}

			return
		}

		if (value[key] !== undefined) {
			found.push(object(value[key]))
		}

		for (const child of Object.values(value)) {
			visit(child)
		}
	}

	visit(root)

	return found
}

function related(root: JsonObject): RecommendedVideo[] {
	const wrappers = [
		...findNodes(root, 'lockupViewModel').map((node) => ({ lockupViewModel: node })),
		...findNodes(root, 'compactVideoRenderer').map((node) => ({ compactVideoRenderer: node })),
	]

	return wrappers.flatMap((wrapper) => {
		const node = Parser.parseItem(wrapper)
		const lockup = parseLockup(node)

		if (lockup) {
			return [
				{
					videoId: lockup.id,
					title: lockup.title,
					author: lockup.channelName ?? '',
					authorId: lockup.channelId ?? '',
					authorVerified: false,
					authorThumbnail: lockup.avatarUrl ?? '',
					lengthSeconds: lockup.durationSeconds ?? 0,
					viewCountText: String(lockup.views),
					published: lockup.uploadedAt === null ? null : new Date(lockup.uploadedAt).toISOString(),
					publishedText: '',
				},
			]
		}

		if (!node.is(YTNodes.CompactVideo)) {
			return []
		}

		const publishedText = node.published?.toString() ?? ''
		const published = parseRelativeDate(publishedText)

		return [
			{
				videoId: node.video_id,
				title: node.title.toString(),
				author: node.author.name,
				authorId: node.author.id,
				authorVerified: node.author.is_verified ?? false,
				authorThumbnail: node.author.thumbnails.at(0)?.url ?? '',
				lengthSeconds: node.duration.seconds,
				viewCountText: node.short_view_count?.toString() ?? '',
				published: published === null ? null : new Date(published).toISOString(),
				publishedText,
			},
		]
	})
}

export function parseNext(
	next: JsonObject,
): Pick<
	VideoDocument,
	| 'likeCount'
	| 'subCountText'
	| 'authorVerified'
	| 'authorThumbnail'
	| 'recommended'
	| 'musicTracks'
> & { nextDescription: string } {
	const owner = findNodes(next, 'videoOwnerRenderer').at(0) ?? {}
	const { thumbnails } = object(owner.thumbnail)
	const avatar = Array.isArray(thumbnails) ? text(object(thumbnails.at(0)).url) : ''
	const likes = findNodes(next, 'likeCountEntity').at(0)
	const badges = Array.isArray(owner.badges) ? owner.badges : []
	const secondary = findNodes(next, 'videoSecondaryInfoRenderer').at(0)

	const tracks = findNodes(next, 'videoDescriptionMusicSectionRenderer')
		.flatMap((section) => findNodes(section, 'carouselLockupRenderer'))
		.map((track) => {
			const rows = findNodes(track, 'infoRowRenderer')

			function value(label: string): string {
				return text(rows.find((row) => text(row.title).toLowerCase() === label)?.defaultMetadata)
			}

			return {
				song: value('song') || text(track.title),
				artist: value('artist'),
				album: value('album'),
				license: value('licensed to youtube by'),
			}
		})

	return {
		likeCount: Number(likes?.likeCountIfIndifferentNumber ?? 0),
		subCountText: text(owner.subscriberCountText),
		authorVerified: badges.some((badge) =>
			text(object(object(badge).metadataBadgeRenderer).style).includes('VERIFIED'),
		),
		authorThumbnail: avatar,
		nextDescription: text(secondary?.description),
		recommended: related(next),
		musicTracks: tracks,
	}
}
