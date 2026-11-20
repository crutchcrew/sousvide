<!--
	An `Avatar` for Svelte islands: pictures the browser holds before they are saved (an object URL),
	names that change as they are typed, and lists that render on the client. It looks like `Avatar`
	and shares `avatar.css`, but isn't an Astro component, so it updates in place. `seed` picks the
	color (the name by default) while the initials always come from `name`. Not a control: it is
	hidden from assistive technology.
-->
<script lang="ts">
	import type { ClassValue } from 'svelte/elements'

	import './avatar.css'
	import { getHash, getInitials, getPixelSize, type Size } from './avatar.utils'

	interface Props {
		name: string
		/** The picture to show over the initials; null shows the initials. */
		src: string | null
		/** What the color is derived from, so one person keeps one color; defaults to `name`. */
		seed?: string
		size?: Size
		class?: ClassValue
	}

	let { name, src, seed, size = 'md', class: className }: Props = $props()

	const initials = $derived(getInitials(name))

	const pixels = $derived(getPixelSize(size))
</script>

<span
	aria-hidden="true"
	data-slot="avatar"
	data-size={size}
	class={className}
	style:--avatar-hash={getHash(seed ?? name)}
>
	{#if src}
		<img {src} alt="" width={pixels} height={pixels} loading="lazy" decoding="async" />
	{:else}
		<span data-slot="avatar-fallback">{initials}</span>
	{/if}
</span>
