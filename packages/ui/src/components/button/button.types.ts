export interface ButtonOwnProps {
	variant?: 'primary' | 'secondary' | 'outline' | 'ghost' | 'destructive'
	size?: 'sm' | 'md' | 'lg'
	/** A square button holding only an icon; give it an `aria-label`. */
	icon?: boolean
}
