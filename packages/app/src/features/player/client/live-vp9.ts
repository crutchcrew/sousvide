import type { LiveVp9Format } from '@sousvide/player/playback'

import type { TXmlNode } from './live-dvr'

interface LiveVp9Opts {
	formats: LiveVp9Format[]
	/** Where a level's segments are, by itag; the segment number follows it. */
	segmentUrl: (itag: number) => string
}

function children(node: TXmlNode, tagName: string): TXmlNode[] {
	// TXml also retains whitespace text nodes; the shared DVR type describes its element subset.
	// oxlint-disable-next-line anti-slop/no-runtime-typeof
	return node.children.filter((child) => typeof child !== 'string' && child.tagName === tagName)
}

function findChild(node: TXmlNode, tagName: string): TXmlNode | undefined {
	// oxlint-disable-next-line anti-slop/no-runtime-typeof
	return node.children.find((child) => typeof child !== 'string' && child.tagName === tagName)
}

function cloneNode(node: TXmlNode, parent: TXmlNode): TXmlNode {
	const copy: TXmlNode = {
		tagName: node.tagName,
		attributes: { ...node.attributes },
		children: [],
		parent,
	}

	copy.children = node.children.map((child) =>
		// oxlint-disable-next-line anti-slop/no-runtime-typeof
		typeof child === 'string' ? child : cloneNode(child, copy),
	)

	return copy
}

/** Prevent the new WebM sets from inheriting an MP4 initialization URL from the Period. */
function keepOriginalInitialization(periodTemplate: TXmlNode | undefined, sets: TXmlNode[]): void {
	const initialization = periodTemplate?.attributes.initialization

	if (periodTemplate === undefined || initialization === undefined) {
		return
	}

	for (const set of sets) {
		let template = findChild(set, 'SegmentTemplate')

		if (template === undefined) {
			template = cloneNode(periodTemplate, set)

			set.children.push(template)
		}

		if (!Object.hasOwn(template.attributes, 'initialization')) {
			template.attributes.initialization = initialization
		}
	}

	delete periodTemplate.attributes.initialization
}

/** Add one WebM AdaptationSet per level, sharing the already extended DASH segment numbering. */
export function addLiveVp9(mpd: TXmlNode, { formats, segmentUrl }: LiveVp9Opts): void {
	if (formats.length === 0) {
		return
	}

	for (const period of children(mpd, 'Period')) {
		const sets = children(period, 'AdaptationSet')
		const video = sets.find((set) => set.attributes.mimeType === 'video/mp4')
		const periodTemplate = findChild(period, 'SegmentTemplate')
		const source = video && (findChild(video, 'SegmentTemplate') ?? periodTemplate)

		if (video === undefined || source === undefined) {
			continue
		}

		keepOriginalInitialization(periodTemplate, sets)

		for (const format of formats) {
			const id = `live-vp9-${format.itag}`

			if (sets.some((set) => set.attributes.id === id)) {
				continue
			}

			const set: TXmlNode = {
				tagName: 'AdaptationSet',
				attributes: { id, mimeType: 'video/webm', contentType: 'video', segmentAlignment: 'true' },
				children: [],
				parent: period,
			}

			/*
			 * Copy the H.264 set's roles: Shaka gives ABR only variants whose roles match the playing one,
			 * so a role-less VP9 set was reachable only by a manual pick.
			 */
			for (const role of children(video, 'Role')) {
				set.children.push(cloneNode(role, set))
			}

			const template = cloneNode(source, set)
			template.attributes = { ...periodTemplate?.attributes, ...template.attributes }
			delete template.attributes.initialization
			template.attributes.media = `${segmentUrl(format.itag)}$Number$`

			// A local template can override just attributes while inheriting the Period's timeline.
			const inheritedTimeline = periodTemplate && findChild(periodTemplate, 'SegmentTimeline')

			if (children(template, 'SegmentTimeline').length === 0 && inheritedTimeline !== undefined) {
				template.children.push(cloneNode(inheritedTimeline, template))
			}

			const representation: TXmlNode = {
				tagName: 'Representation',
				attributes: {
					id,
					codecs: format.codecs,
					width: `${format.width}`,
					height: `${format.height}`,
					frameRate: `${format.fps}`,
					bandwidth: `${format.bandwidth}`,
				},
				children: [],
				parent: set,
			}

			set.children.push(template, representation)
			period.children.push(set)
		}
	}
}
