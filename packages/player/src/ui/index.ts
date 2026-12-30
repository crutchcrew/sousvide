import HoldSpeed from './capabilities/hold-speed.svelte'
import Keyboard from './capabilities/keyboard.svelte'
import MediaSession from './capabilities/media-session.svelte'
import ScrollLock from './capabilities/scroll-lock.svelte'
import Skip from './capabilities/skip.svelte'
import SleepTimer from './capabilities/sleep-timer.svelte'
import SwipeDown from './capabilities/swipe-down.svelte'
import TapSeek from './capabilities/tap-seek.svelte'
import AirplayButton from './controls/airplay-button.svelte'
import Controls from './controls/controls.svelte'
import FullscreenButton from './controls/fullscreen-button.svelte'
import LiveButton from './controls/live-button.svelte'
import PipButton from './controls/pip-button.svelte'
import PlayButton from './controls/play-button.svelte'
import ProgressBarHeatmap from './controls/progress-bar-heatmap.svelte'
import ProgressBarPreview from './controls/progress-bar-preview.svelte'
import ProgressBarSegment from './controls/progress-bar-segment.svelte'
import ProgressBar from './controls/progress-bar.svelte'
import QualityBadge from './controls/quality-badge.svelte'
import Spacer from './controls/spacer.svelte'
import Time from './controls/time-display.svelte'
import Volume from './controls/volume-control.svelte'
import Captions from './overlays/captions.svelte'
import Error from './overlays/error.svelte'
import Loading from './overlays/loading.svelte'
import PlayPauseIndicator from './overlays/play-pause-indicator.svelte'
import SeekIndicator from './overlays/seek-indicator.svelte'
import SpeedIndicator from './overlays/speed-indicator.svelte'
import Ambient from './picture/ambient.svelte'
import Video from './picture/video.svelte'
import Root from './player.svelte'
import SettingsAmbient from './settings/ambient.svelte'
import SettingsAudio from './settings/audio.svelte'
import SettingsCaptions from './settings/captions.svelte'
import SettingsFullscreen from './settings/fullscreen.svelte'
import SettingsItem from './settings/item.svelte'
import SettingsLoop from './settings/loop.svelte'
import SettingsQuality from './settings/quality.svelte'
import SettingsSeparator from './settings/separator.svelte'
import Settings from './settings/settings.svelte'
import SettingsSleepTimer from './settings/sleep-timer.svelte'
import SettingsSpeed from './settings/speed.svelte'
import SettingsStream from './settings/stream.svelte'

/**
 * The player: `Player` is the root and holds the context, every `Player.*` part reads it, and a
 * player is whatever its children declare. A part that isn't rendered isn't there: leaving out
 * `Player.Keyboard` turns the keys off, leaving out `Player.Controls` leaves a bare picture.
 */
export const Player = Object.assign(Root, {
	Video,
	Ambient,
	Captions,
	Controls,
	ProgressBar,
	ProgressBarSegment,
	ProgressBarPreview,
	ProgressBarHeatmap,
	PlayButton,
	Volume,
	Time,
	LiveButton,
	QualityBadge,
	PipButton,
	AirplayButton,
	FullscreenButton,
	Spacer,
	Settings,
	SettingsQuality,
	SettingsSpeed,
	SettingsSeparator,
	SettingsStream,
	SettingsCaptions,
	SettingsAudio,
	SettingsAmbient,
	SettingsLoop,
	SettingsSleepTimer,
	SettingsFullscreen,
	SettingsItem,
	SeekIndicator,
	PlayPauseIndicator,
	SpeedIndicator,
	Loading,
	Error,
	Keyboard,
	MediaSession,
	SleepTimer,
	HoldSpeed,
	TapSeek,
	SwipeDown,
	ScrollLock,
	Skip,
})

export {
	getPlayerContext,
	type PlayerEventMap,
	type PlayerSpec,
	type PlayerState,
	type ProgressSegment,
	type StoryboardSource,
} from './player.state'

export { isCharacterKey, keyCaps, usesOptionKey } from './shortcut-keys'

export { PLAYER_SHORTCUTS, SHORTCUT_GROUPS, type Shortcut } from './shortcuts'

export type { SkipRange } from './skip-ranges'
