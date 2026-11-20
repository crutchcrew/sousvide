export interface ChannelImage {
	url: string
	width: number
	height: number
}

export function bannerImages(image: string | null): ChannelImage[] {
	if (image === null) {
		return []
	}

	const clean = image.replace(/[=]w\d+.*$/u, '')
	const suffix = /[=]w\d+(?<suffix>.*)$/u.exec(image)?.groups?.suffix ?? ''

	return [
		[2560, 424],
		[2120, 351],
		[1060, 175],
		[512, 288],
	].map(([width, height]) => ({
		url: `${clean}${width === 512 ? '' : `=w${width}${suffix}`}`,
		width,
		height,
	}))
}

export function avatarImages(image: string | null): ChannelImage[] {
	if (image === null) {
		return []
	}

	const clean = image.replace(/[=]s\d+[^/]*$/u, '')

	return [32, 48, 76, 100, 176, 512].map((size) => ({
		url: `${clean}=s${size}`,
		width: size,
		height: size,
	}))
}
