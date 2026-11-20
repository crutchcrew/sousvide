import { linkify } from '#/lib/linkify'
import type {
	communityContract,
	communityPostContract,
} from '#/server/invidious/contracts/community'
import { decodeDate } from '#/server/invidious/decode-date'
import { searchPlaylist, searchVideo } from '#/server/invidious/items'
import { authorThumbnails } from '#/server/invidious/urls'
import { parseViewCount } from '#/server/youtube'

import type {
	AttachmentData,
	ChoiceData,
	CommunityDocument,
	ImageData,
	PostData,
} from './community'

type Post = typeof communityPostContract.infer

type Attachment = NonNullable<Post['attachment']>

interface Image {
	url: string
	width: number
	height: number
}

interface ChoiceJson {
	text: string
	image?: Image[]
	isCorrect?: boolean
}

const EDITED = ' (edited)'

const IMAGE_QUALITIES = [320, 560, 640, 1280, 2000]

export function communityJson(
	document: CommunityDocument,
	origin: string,
): typeof communityContract.infer {
	const result: typeof communityContract.infer = {
		authorId: document.authorId,
		comments: document.posts.map((post) => postJson(post, document.authorId, origin)),
	}

	if (document.singlePost) {
		result.singlePost = true
	}

	if (document.continuation !== null) {
		result.continuation = document.continuation
	}

	return result
}

function postJson(post: PostData, ucid: string, origin: string): Post {
	const edited = post.publishedText.endsWith(EDITED)
	const publishedText = edited ? post.publishedText.slice(0, -EDITED.length) : post.publishedText

	const result: Post = {
		author: post.author,
		authorThumbnails: authorThumbnails(origin, post.authorImage),
		authorId: post.authorId,
		authorUrl: post.authorId === '' ? '' : `/channel/${post.authorId}`,
		isEdited: edited,
		content: post.content,
		contentHtml: linkify(post.content),
		published: decodeDate(publishedText),
		publishedText,
		likeCount: parseViewCount(post.likeCount),
		replyCount: parseViewCount(post.replyCount),
		commentId: post.id,
		authorIsChannelOwner: post.authorId === ucid,
	}

	if (post.attachment !== null) {
		result.attachment = attachmentJson(post.attachment, origin)
	}

	return result
}

/* Upstream resizes any post image to s640 first and then emits the five fixed widths at the same aspect ratio. */
export function imageSizes(image: ImageData | null, origin: string): Image[] {
	if (image === null) {
		return []
	}

	const aspect = image.width / image.height
	const base = image.url.replace(/[=]w\d+-h\d+(?:-p)?(?:-nd)?(?:-df)?(?:-rwa)?/u, '=s640')
	const path = new URL(base, origin).pathname.replace(/^\/ggpht/u, '')

	return IMAGE_QUALITIES.map((quality) => ({
		url: new URL(`/ggpht${path.replace(/[=]s\d+/u, `=s${quality}`)}`, origin).href,
		width: quality,
		height: Math.ceil(quality / aspect),
	}))
}

function choiceJson(choice: ChoiceData, origin: string, quiz: boolean) {
	const result: ChoiceJson = { text: choice.text }

	if (!quiz && choice.image !== null) {
		result.image = imageSizes(choice.image, origin)
	}

	if (quiz) {
		result.isCorrect = choice.isCorrect
	}

	return result
}

function attachmentJson(attachment: AttachmentData, origin: string): Attachment {
	if (attachment.kind === 'image') {
		return { type: 'image', imageThumbnails: imageSizes(attachment.image, origin) }
	}

	if (attachment.kind === 'multiImage') {
		return {
			type: 'multiImage',
			images: attachment.images.map((image) => imageSizes(image, origin)),
		}
	}

	if (attachment.kind === 'poll' || attachment.kind === 'quiz') {
		return {
			type: attachment.kind,
			totalVotes: parseViewCount(attachment.totalVotes.split(' ')[0]),
			choices: attachment.choices.map((choice) =>
				choiceJson(choice, origin, attachment.kind === 'quiz'),
			),
		}
	}

	if (attachment.kind === 'video') {
		return searchVideo(attachment.item, origin)
	}

	if (attachment.kind === 'playlist') {
		return searchPlaylist(attachment.item, origin)
	}

	return { type: 'unknown', error: 'Unrecognized attachment type.' }
}
