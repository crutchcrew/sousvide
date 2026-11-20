type ButtonType = 'button' | 'submit' | 'reset'

type LinkOrButtonAttributes =
	| { type: ButtonType; disabled: boolean | undefined }
	| { href: string }
	| { role: 'link'; 'aria-disabled': 'true'; tabindex: -1 }

/**
 * Attributes for a control that renders as a link when it has an `href` and as a button otherwise.
 * A disabled link drops its `href`, stays announced as a link and leaves the tab order; a button
 * defaults to `type="button"` so it never submits a form by accident.
 */
export function linkOrButton(
	href: string | null | undefined,
	disabled: boolean | null | undefined,
	type: ButtonType | null | undefined,
): LinkOrButtonAttributes {
	if (href === null || href === undefined) {
		return { type: type ?? 'button', disabled: disabled ?? undefined }
	}

	return disabled === true ? { role: 'link', 'aria-disabled': 'true', tabindex: -1 } : { href }
}
