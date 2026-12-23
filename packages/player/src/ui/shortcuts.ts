import type { PlayerState } from './player.state'

/** Fraction of full volume one up/down press changes. */
const VOLUME_STEP = 0.05

/** How far J and L skip, in seconds. The arrows skip by the account's `seekStep`. */
const LETTER_SKIP = 10

/** The headings of the shortcuts dialog, in its order. */
export const SHORTCUT_GROUPS = ['Playback', 'General', 'Captions', 'Page'] as const

/** A keyboard shortcut: what `Player.Keyboard` runs, and what a shortcuts dialog lists. */
export interface Shortcut {
	group: (typeof SHORTCUT_GROUPS)[number]
	label: string
	/** The keys that trigger it, each as `shortcutKey` names it. */
	keys: readonly string[]
	/** Runs again while the key is held. */
	repeat?: boolean
	/** Works before a video loads and after it fails, as it doesn't act on the video. */
	anytime?: boolean
	/** The key stays with the browser while this is false. */
	when?: (player: PlayerState) => boolean
	run: (player: PlayerState, event: KeyboardEvent, key: string) => void
}

function canSeek(player: PlayerState): boolean {
	return player.canSeek
}

function canStepFrames(player: PlayerState): boolean {
	return player.paused && !player.live && player.canSeek
}

function canChangeSpeed(player: PlayerState): boolean {
	return !player.speedHeld
}

function hasChapters(player: PlayerState): boolean {
	return player.canSeek && player.chapterStarts.length > 0
}

/** The player's own keys. The page adds its own next to them. */
export const PLAYER_SHORTCUTS: readonly Shortcut[] = [
	{
		group: 'Playback',
		label: 'Play or pause',
		keys: [' ', 'k'],
		run: (player) => {
			player.togglePlay()
		},
	},
	{
		group: 'Playback',
		label: 'Back 10 seconds',
		keys: ['j'],
		repeat: true,
		run: (player) => {
			player.seekBy(-LETTER_SKIP)
		},
	},
	{
		group: 'Playback',
		label: 'Forward 10 seconds',
		keys: ['l'],
		repeat: true,
		run: (player) => {
			player.seekForward(LETTER_SKIP)
		},
	},
	{
		group: 'Playback',
		label: 'Back by the arrow key skip',
		keys: ['ArrowLeft'],
		repeat: true,
		run: (player) => {
			player.seekBy(-player.seekStep)
		},
	},
	{
		group: 'Playback',
		label: 'Forward by the arrow key skip',
		keys: ['ArrowRight'],
		repeat: true,
		run: (player, { target }) => {
			/* On the seek bar the arrows only scrub; elsewhere a forward seek may skip a sponsor first. */
			if (target instanceof HTMLElement && target.closest('[data-player-seek]')) {
				player.seekBy(player.seekStep)
			} else {
				player.seekForward()
			}
		},
	},
	{
		group: 'Playback',
		label: 'Go to 0% to 90%',
		keys: ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9'],
		when: canSeek,
		run: (player, _event, key) => {
			player.seekToFraction(Number(key) / 10)
		},
	},
	{
		group: 'Playback',
		label: 'Go to the start',
		keys: ['Home'],
		when: canSeek,
		run: (player) => {
			player.seekToFraction(0)
		},
	},
	{
		group: 'Playback',
		label: 'Go to the end, or to live',
		keys: ['End'],
		when: canSeek,
		run: (player) => {
			if (player.live) {
				player.goLive()
			} else {
				player.seekToFraction(1)
			}
		},
	},
	{
		group: 'Playback',
		label: 'Previous chapter',
		keys: ['Chapter+ArrowLeft'],
		when: hasChapters,
		run: (player) => {
			player.seekChapter(-1)
		},
	},
	{
		group: 'Playback',
		label: 'Next chapter',
		keys: ['Chapter+ArrowRight'],
		when: hasChapters,
		run: (player) => {
			player.seekChapter(1)
		},
	},
	{
		group: 'Playback',
		label: 'Previous frame, while paused',
		keys: [','],
		repeat: true,
		when: canStepFrames,
		run: (player) => {
			player.stepFrame(-1)
		},
	},
	{
		group: 'Playback',
		label: 'Next frame, while paused',
		keys: ['.'],
		repeat: true,
		when: canStepFrames,
		run: (player) => {
			player.stepFrame(1)
		},
	},
	{
		group: 'Playback',
		label: 'Slower',
		keys: ['<'],
		repeat: true,
		when: canChangeSpeed,
		run: (player) => {
			player.stepSpeed(-1)
		},
	},
	{
		group: 'Playback',
		label: 'Faster',
		keys: ['>'],
		repeat: true,
		when: canChangeSpeed,
		run: (player) => {
			player.stepSpeed(1)
		},
	},
	{
		group: 'General',
		label: 'Volume up',
		keys: ['ArrowUp'],
		repeat: true,
		run: (player) => {
			player.nudgeVolume(VOLUME_STEP)
		},
	},
	{
		group: 'General',
		label: 'Volume down',
		keys: ['ArrowDown'],
		repeat: true,
		run: (player) => {
			player.nudgeVolume(-VOLUME_STEP)
		},
	},
	{
		group: 'General',
		label: 'Mute or unmute',
		keys: ['m'],
		run: (player) => {
			player.toggleMute()
			player.revealVolume()
			player.announce(player.video?.muted === true ? 'Muted' : 'Unmuted')
		},
	},
	{
		group: 'General',
		label: 'Enter or leave fullscreen',
		keys: ['f'],
		run: (player) => {
			// oxlint-disable-next-line eslint/no-void -- toggleFullscreen handles its own refusals and never rejects.
			void player.toggleFullscreen()
		},
	},
	{
		group: 'General',
		label: 'Leave fullscreen',
		keys: ['Escape'],
		/* Elsewhere the browser owns Esc, and the native player has its own. */
		when: (player) => player.inPageFullscreen,
		run: (player) => {
			player.exitInPageFullscreen()
		},
	},
	{
		group: 'Captions',
		label: 'Captions on or off',
		keys: ['c'],
		when: (player) => player.textTracks.length > 0,
		run: (player) => {
			player.toggleCaptions()
		},
	},
]
