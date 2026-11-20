import type { User } from './user'

/** True for signed-in users with the `admin` role. */
export function isAdmin(user: User | null): boolean {
	return user?.role === 'admin'
}
