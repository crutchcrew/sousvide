/*
 * The widths the app renders thumbnails at. The image endpoint accepts only these, so a width added
 * to a component has to be added here, or its requests return 400.
 */
export const THUMBNAIL_WIDTHS = [320, 480, 640, 960, 1280]

/* Shorts' 9:16 oardefault is 720 pixels wide. */
export const SHORT_THUMBNAIL_WIDTHS = [240, 360, 480, 720]

/* The 4:3 hqdefault fallback exists for every video but is only 480 pixels wide. */
export const FALLBACK_THUMBNAIL_WIDTHS = [320, 480]

/* Playlist cards are never wider than 640. */
export const PLAYLIST_THUMBNAIL_WIDTHS = [320, 480, 640]

/* The channel banner is the one local image (`/img/usr/…`) rendered through astro:assets. */
export const BANNER_WIDTH = 2560

export const BANNER_HEIGHT = 427
