import type { Locale } from './paraglide/runtime'

/**
 * The languages the app offers, as BCP 47 tags. A catalog in `messages/` can be incomplete: no request
 * gets its language until the tag is added here.
 */
export const OFFERED_LOCALES: readonly Locale[] = ['en']
