/*
 * WCAG contrast of the token pairs defined in packages/ui/src/theme.css, both schemes. Parses the `:root`
 * declarations (`light-dark(a, b)`, `oklch(...)`, `var(--x)`) and prints a table of the ratios
 * (`--md` for Markdown). Exits 1 when a pair is below its minimum.
 *   bun scripts/contrast.ts [--md]
 */

import { argv, file } from 'bun'

import { invariant } from '@crutchcrew/invariant'

type Scheme = 'light' | 'dark'

type RGBA = [number, number, number, number]

const css = await file(new URL('../../ui/src/theme.css', import.meta.url)).text()

const markdown = argv.includes('--md')

const declarations = new Map<string, string>()

for (const block of css.matchAll(/:root\s*\{(?<body>[^}]*)\}/gu)) {
	const body = block.groups?.body ?? ''

	for (const declaration of body.matchAll(/(?<name>--[\w-]+)\s*:\s*(?<value>[^;]+);/gu)) {
		const { name = '', value = '' } = declaration.groups ?? {}

		if (!declarations.has(name)) {
			declarations.set(name, value.trim())
		}
	}
}

function splitTopLevel(value: string): string[] {
	const parts: string[] = []
	let depth = 0
	let current = ''

	for (const char of value) {
		if (char === '(') {
			depth += 1
		}

		if (char === ')') {
			depth -= 1
		}

		if (char === ',' && depth === 0) {
			parts.push(current.trim())
			current = ''
		} else {
			current += char
		}
	}

	parts.push(current.trim())

	return parts
}

function resolve(value: string, scheme: Scheme): string {
	const trimmed = value.trim()
	const lightDark = /^light-dark\((?<args>.*)\)$/su.exec(trimmed)

	if (lightDark) {
		const [light = '', dark = ''] = splitTopLevel(lightDark.groups?.args ?? '')

		return resolve(scheme === 'light' ? light : dark, scheme)
	}

	const reference = /^var\((?<name>--[\w-]+)\)$/u.exec(trimmed)

	if (reference) {
		const name = reference.groups?.name ?? ''
		const referenced = declarations.get(name)

		if (referenced === undefined) {
			throw new Error(`unresolved ${name}`)
		}

		return resolve(referenced, scheme)
	}

	return trimmed
}

function gammaEncode(channel: number): number {
	const clamped = Math.min(1, Math.max(0, channel))

	return clamped <= 0.0031308 ? 12.92 * clamped : 1.055 * clamped ** (1 / 2.4) - 0.055
}

/** Converts oklch (lightness 0–1, chroma, hue in degrees, alpha) to gamma-encoded sRGB. */
function oklch([lightness, chroma, hueDegrees, alpha]: RGBA): RGBA {
	const hue = (hueDegrees * Math.PI) / 180
	const a = chroma * Math.cos(hue)
	const b = chroma * Math.sin(hue)
	const l = (lightness + 0.3963377774 * a + 0.2158037573 * b) ** 3
	const m = (lightness - 0.1055613458 * a - 0.0638541728 * b) ** 3
	const s = (lightness - 0.0894841775 * a - 1.291485548 * b) ** 3

	return [
		gammaEncode(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s),
		gammaEncode(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s),
		gammaEncode(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s),
		alpha,
	]
}

function parseAlpha(alpha: string | undefined): number {
	if (alpha === undefined) {
		return 1
	}

	return alpha.endsWith('%') ? Number(alpha.slice(0, -1)) / 100 : Number(alpha)
}

function parseColor(value: string): RGBA {
	const match =
		/^oklch\(\s*(?<l>[\d.]+)\s+(?<c>[\d.]+)\s+(?<h>[\d.]+)\s*(?:\/\s*(?<alpha>[\d.]+%?))?\s*\)$/u.exec(
			value,
		)

	if (!match?.groups) {
		throw new Error(`cannot parse ${value}`)
	}

	const { l = '', c = '', h = '', alpha } = match.groups

	return oklch([Number(l), Number(c), Number(h), parseAlpha(alpha)])
}

/** A role name with an optional Tailwind opacity modifier, e.g. `scrim/60`. */
function token(name: string, scheme: Scheme): RGBA {
	const [base = ''] = name.split('/')
	const modifier = name.split('/').at(1)
	const color = parseColor(resolve(`var(--${base})`, scheme))

	if (modifier !== undefined) {
		color[3] *= Number(modifier) / 100
	}

	return color
}

function over(top: RGBA, bottom: RGBA): RGBA {
	const alpha = top.at(3) ?? 1

	return [
		top[0] * alpha + bottom[0] * (1 - alpha),
		top[1] * alpha + bottom[1] * (1 - alpha),
		top[2] * alpha + bottom[2] * (1 - alpha),
		1,
	]
}

function linearize(channel: number): number {
	return channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4
}

function luminance([r, g, b]: RGBA): number {
	return 0.2126 * linearize(r) + 0.7152 * linearize(g) + 0.0722 * linearize(b)
}

function ratio(foreground: RGBA, background: RGBA): number {
	const l1 = luminance(foreground)
	const l2 = luminance(background)

	return Math.round(((Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05)) * 100) / 100
}

function hex([r, g, b]: RGBA): string {
	return `#${[r, g, b]
		.map((channel) =>
			Math.round(channel * 255)
				.toString(16)
				.padStart(2, '0'),
		)
		.join('')}`
}

const WHITE: RGBA = [1, 1, 1, 1]

/** [foreground, background, minimum ratio (0: decorative), where it is used]. */
const PAIRS: [string, string, number, string][] = [
	['foreground', 'background', 4.5, 'body text'],
	['foreground', 'surface', 4.5, 'text on cards'],
	['foreground', 'surface-raised', 4.5, 'text in menus and dialogs'],
	['foreground', 'surface-sunken', 4.5, 'text in wells'],
	['foreground', 'muted', 4.5, 'text on hover rows, active tabs'],
	['muted-foreground', 'background', 4.5, 'secondary text'],
	['muted-foreground', 'surface', 4.5, 'secondary text on cards'],
	['muted-foreground', 'surface-raised', 4.5, 'secondary text in menus'],
	['muted-foreground', 'surface-sunken', 4.5, 'placeholder in wells'],
	['muted-foreground', 'muted', 4.5, 'inactive toggle item'],
	['accent', 'background', 4.5, 'links, active icons'],
	['accent', 'surface-raised', 4.5, 'accent text in menus'],
	['accent-foreground', 'accent', 4.5, 'filled buttons'],
	['destructive', 'background', 4.5, 'destructive text, errors'],
	['destructive', 'surface-raised', 4.5, 'destructive menu item'],
	['destructive-foreground', 'destructive', 4.5, 'destructive buttons'],
	['success', 'background', 4.5, 'success text'],
	['success-foreground', 'success', 4.5, 'success fill'],
	['warning', 'background', 4.5, 'warning text (members-only banner)'],
	['info', 'background', 4.5, 'info text'],
	['on-media', 'media-red', 4.5, 'LIVE badge'],
	['upcoming-foreground', 'upcoming', 4.5, 'UPCOMING badge'],
	['on-media', 'media-blue', 4.5, 'PREMIERE badge'],
	['on-media', 'scrim/75', 4.5, 'duration badge over a white frame'],
	['on-media', 'scrim/72', 4.5, 'thumbnail duration badge over a white frame'],
	['media-ink', 'on-media', 4.5, 'quality pill'],
	['thumbnail-icon', 'thumbnail-1', 0, 'thumbnail stand-in icon (decorative)'],
	['thumbnail-icon', 'thumbnail-6', 0, 'thumbnail stand-in icon (decorative)'],
	['on-media', 'scrim/60', 4.5, 'control bar text over a white frame'],
	['on-media', 'media-tooltip', 4.5, 'seek time pill over a white frame'],
	['input', 'background', 3, 'control border'],
	['input', 'surface-raised', 3, 'control border in dialogs'],
	['ring', 'background', 3, 'focus ring'],
	['ring', 'surface-raised', 3, 'focus ring in menus'],
	['ring-strong', 'background', 3, 'selected chip focus ring'],
	['accent', 'background', 3, 'progress and played bars'],
	['media-red', 'background', 3, 'live dot'],
	['border', 'background', 0, 'divider (decorative)'],
	['muted', 'background', 0, 'quiet fill (decorative)'],
	['surface', 'background', 0, 'card surface (decorative)'],
	['surface-raised', 'background', 0, 'raised surface (decorative)'],
]

let failures = 0

const rows: string[] = []

for (const [foreground, background, minimum, where] of PAIRS) {
	const cells: string[] = []

	for (const scheme of ['light', 'dark'] as const) {
		// Media roles sit on a video frame: composite over white, the worst case for a dark scrim.
		const media = background.startsWith('scrim') || background === 'media-tooltip'

		const base = media ? WHITE : token('background', scheme)
		const backgroundColor = over(token(background, scheme), base)
		const foregroundColor = over(token(foreground, scheme), backgroundColor)
		const value = ratio(foregroundColor, backgroundColor)
		const failed = minimum > 0 && value < minimum

		if (failed) {
			failures += 1
		}

		cells.push(`${value.toFixed(2)}${failed ? ' ✗' : ''}`)

		if (!markdown) {
			invariant.log(
				`${scheme.padEnd(5)} ${value.toFixed(2).padStart(6)}${failed ? ' ✗' : '  '} ${hex(foregroundColor)} on ${hex(backgroundColor)}  ${foreground} / ${background}  (${where})`,
			)
		}
	}

	rows.push(
		`| \`${foreground}\` / \`${background}\` | ${where} | ${minimum || '—'} | ${cells.join(' | ')} |`,
	)
}

if (markdown) {
	invariant.log('| Pair | Where | Min | Light | Dark |')
	invariant.log('|---|---|---|---|---|')

	for (const row of rows) {
		invariant.log(row)
	}
}

if (failures > 0) {
	invariant.error(`${failures} pair(s) below minimum`)
	// oxlint-disable-next-line eslint/no-undef
	process.exit(1)
}
