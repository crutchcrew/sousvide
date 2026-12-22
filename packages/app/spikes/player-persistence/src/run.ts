/*
 * Plays, goes watch → home → watch by clicking links, and posts what the video did to the server. The page
 * drives itself, so a stock browser needs no automation. Module state survives ClientRouter navigations.
 *
 * ?matrix=<name>     runs MATRIX one after another in this tab, saving <name>-<case>.json each
 * ?label=<name>      a single run, saving <name>.json
 * ?moveBefore=off    forces Astro's detach/reattach path (public/probe.js)
 * ?host=still        swaps only <main>, so the host never moves
 * ?gesture=1         waits for a tap, for unmuted playback
 * ?lock=1            after the navigations, waits for the screen to be locked and unlocked
 */
import { read } from './measure'
import { keepHostStill, noteVideoEvents, recordPlayback, reportProgress } from './record'
import { describeRun } from './result'
import { note, show, spike, swaps, until, wait } from './spike'

const MATRIX = [
	['persist-1', ''],
	['persist-2', ''],
	['persist-3', ''],
	['detach-1', '&moveBefore=off'],
	['detach-2', '&moveBefore=off'],
	['detach-3', '&moveBefore=off'],
	['still-1', '&host=still'],
	['still-2', '&host=still'],
	['still-3', '&host=still'],
] as const

const PHASE_MS = 7000

/* ManagedMediaSource fills about 30 s and then asks for nothing until about 10 s are left. */
const GROWTH_TIMEOUT_MS = 45_000

const { options } = spike

function segments(): number {
	return performance
		.getEntriesByType('resource')
		.filter(({ name }) => name.includes('/media/video-')).length
}

/* Stays on a page until media requested after the swap has been appended, so the source is shown to be alive. */
async function stay(video: HTMLVideoElement): Promise<void> {
	await wait(PHASE_MS)
	const swap = swaps.at(-1)
	const deadline = performance.now() + GROWTH_TIMEOUT_MS

	if (swap) {
		await until(
			() => read(video).bufferEnd > swap.start.bufferEnd + 1 || performance.now() > deadline,
		)
		swap.grewTo = read(video).bufferEnd
		swap.stayedMs = performance.now() - swap.start.at
	}
}

async function navigate(name: 'home' | 'watch'): Promise<void> {
	const loaded = new Promise((resolve) => {
		document.addEventListener('astro:page-load', resolve, { once: true })
	})

	document.querySelector<HTMLAnchorElement>(`[data-nav=${name}]`)?.click()
	await loaded
	show(`Playing on ${name}`)
}

async function lockScreen(): Promise<void> {
	show('LOCK the screen now, wait 30 s or more, then unlock and come back here.')
	await until(() => document.visibilityState === 'hidden')
	note('page hidden')
	const hiddenAt = Date.now()
	await until(() => document.visibilityState === 'visible' && Date.now() - hiddenAt > 25_000)
	note('page visible')
	show('Keep the page open for 10 s more.')
	await wait(10_000)
}

async function startOnTap(video: HTMLVideoElement): Promise<void> {
	const button = document.querySelector<HTMLButtonElement>('[data-start]')

	if (!button) {
		return
	}

	button.hidden = false
	await new Promise<void>((resolve) => {
		button.addEventListener(
			'click',
			() => {
				button.hidden = true
				video.muted = false
				// In the click itself, so the browser counts it as the viewer's choice.
				resolve(video.play())
			},
			{ once: true },
		)
	})
}

async function startAlone(video: HTMLVideoElement): Promise<void> {
	await until(() => video.readyState >= HTMLMediaElement.HAVE_FUTURE_DATA)

	try {
		await video.play()
	} catch {
		// Autoplay with sound was refused.
		video.muted = true
		await video.play()
	}
}

function matrixUrl(step: number): string {
	const name = options.get('matrix') ?? ''
	const [label, query] = MATRIX[step] ?? MATRIX[0]

	return `/watch?matrix=${name}&step=${step}&label=${name}-${label}${query}`
}

/* The next run of the matrix, or null after the last. */
function nextStep(): number | null {
	let step = Number(options.get('step') ?? 0) + 1

	// Without a native moveBefore the first runs already detached.
	while (!spike.nativeMoveBefore && MATRIX[step]?.[0].startsWith('detach')) {
		step += 1
	}

	return options.has('matrix') && step < MATRIX.length ? step : null
}

async function save(result: string): Promise<void> {
	const response = await fetch(`/results/${options.get('label')}`, { method: 'POST', body: result })

	const step = nextStep()

	if (step === null) {
		show(`${response.ok ? 'Saved' : 'NOT saved'}\n${result}`)
	} else {
		location.href = matrixUrl(step)
	}
}

async function run(): Promise<void> {
	reportProgress()

	if (options.get('host') === 'still') {
		keepHostStill()
	}

	await until(() => document.querySelector('video') !== null)
	const video = document.querySelector('video')

	if (!video) {
		return
	}

	noteVideoEvents(video)
	await (options.has('gesture') ? startOnTap(video) : startAlone(video))
	await until(() => !video.paused && video.currentTime > 0.5)
	recordPlayback(video)

	const first = read(video)
	const requests = [segments()]
	await wait(PHASE_MS)
	requests.push(segments())
	await navigate('home')
	await stay(video)
	requests.push(segments())
	await navigate('watch')
	await stay(video)
	requests.push(segments())
	const last = read(video)

	if (options.has('lock')) {
		await lockScreen()
	}

	await save(describeRun(video, { first, last, requests }))
}

if (options.has('label')) {
	await run()
} else if (options.has('matrix')) {
	location.replace(matrixUrl(0))
}
