/*
 * The sousvide backup: one JSON file with a user's whole library, written by `features/export` and
 * read back by `features/import`. A change an older reader would misunderstand needs a new version;
 * an added field or list doesn't.
 */

export const BACKUP_FORMAT = 'sousvide-backup'

export const BACKUP_VERSION = 1
