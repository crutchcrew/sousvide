<script lang="ts" module>
	import type { HTMLAttributes } from 'svelte/elements'

	/*
	 * A single choice among a few options, drawn as a pill track with a raised thumb. Its items are
	 * native radios sharing `name`, so it submits with its form and owns focus and arrow-key
	 * selection. Compose it in Svelte: the items read the group from context.
	 */
	type Props = Omit<HTMLAttributes<HTMLDivElement>, 'style' | 'role'> & {
		/** Names the group for assistive technology. */
		label: string
		/** `fill` stretches the items across the row, `compact` keeps their content width, `icons` holds square icon items (label each). */
		variant?: 'fill' | 'compact' | 'icons'
		/** The radios' form field name; a generated one when the value isn't submitted. */
		name?: string
		value?: string | null
		onValueChange?: (value: string) => void
		disabled?: boolean
		required?: boolean
		/** The id of a form the radios belong to when the group sits outside it. */
		form?: string
	}
</script>

<script lang="ts">
	import { setToggleGroup } from './toggle-group-state'

	let {
		label,
		variant = 'fill',
		name,
		value = $bindable(null),
		onValueChange,
		disabled = false,
		required = false,
		form,
		class: className,
		children,
		...rest
	}: Props = $props()

	const id = $props.id()

	setToggleGroup({
		get name() {
			return name ?? id
		},
		get value() {
			return value
		},
		get disabled() {
			return disabled
		},
		get required() {
			return required
		},
		get form() {
			return form
		},
		select(next) {
			value = next
			onValueChange?.(next)
		},
	})
</script>

<div
	role="radiogroup"
	aria-label={label}
	aria-required={required || undefined}
	aria-disabled={disabled || undefined}
	data-slot="toggle-group"
	data-variant={variant}
	class={['toggle-group', className]}
	{...rest}
>
	{@render children?.()}
</div>

<style>
	@layer theme, base, components, utilities;

	@layer components {
		.toggle-group {
			box-sizing: border-box;
			display: inline-flex;
			flex: none;
			align-items: center;
			gap: calc(var(--spacing) * 0.5);
			padding: 3px;
			border-radius: calc(infinity * 1px);
			background: var(--search);

			&[data-variant='fill'] {
				display: flex;
				width: 100%;
			}

			&:is([data-variant='compact'], [data-variant='icons']) {
				height: calc(var(--spacing) * 8);
			}
		}
	}
</style>
