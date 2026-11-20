/** Where a press outside an open menu landed. */
interface OutsidePress {
	/** On a sheet's scrim. */
	onBackdrop: boolean
	/** On another menu's opener (a second card's ⋮). */
	onOpener: boolean
}

/**
 * Whether the press that closed a menu also swallows its click. Normally it doesn't: the click
 * reaches what was pressed, so the link opens and the button acts. A sheet's scrim swallows it,
 * and so does a menu that asks for it with `swallowOutsideClick`, except on another menu's opener,
 * which opens its menu in the same click.
 */
export function swallowsOutsideClick(
	{ onBackdrop, onOpener }: OutsidePress,
	swallowOutsideClick: boolean,
): boolean {
	return onBackdrop || (swallowOutsideClick && !onOpener)
}
