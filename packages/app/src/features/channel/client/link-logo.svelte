<script lang="ts" module>
	import type { LinkBrand } from '#/lib/link-brands'

	/* Only the URLs ship with the page; the browser fetches a logo when a link shows it. */
	const LOGOS = import.meta.glob<string>('./logos/*.svg', {
		query: '?url',
		import: 'default',
		eager: true,
	})

	export function logoUrl(brand: LinkBrand): string | undefined {
		return LOGOS[`./logos/${brand.slug}.svg`]
	}
</script>

<script lang="ts">
	import { GlobeIcon } from '@lucide/svelte'

	let { brand }: { brand: LinkBrand | null } = $props()

	const logo = $derived(brand ? logoUrl(brand) : undefined)
</script>

{#if logo}
	<!-- A mask, not an image, so the logo takes the text color in either theme. -->
	<span
		aria-hidden="true"
		style:--logo={`url("${logo}")`}
		class="size-4 shrink-0 bg-current mask-(--logo) mask-contain mask-center mask-no-repeat"
	></span>
{:else}
	<GlobeIcon aria-hidden="true" class="size-4 shrink-0" />
{/if}
