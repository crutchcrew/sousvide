<!-- Chooses the language of the site: each choice is a link to the same page in that language. -->
<script module lang="ts">
	export const localeMenuKeys = ['site.language'] as const
</script>

<script lang="ts">
	import { ChevronDownIcon, GlobeIcon } from '@lucide/svelte'
	import { Button } from '@sousvide/ui/button'
	import { Menu, MenuContent, MenuItem, MenuTrigger } from '@sousvide/ui/menu'

	import type { Locale } from '#/i18n/locales'

	let {
		messages,
		locale,
		links,
	}: {
		messages: Record<(typeof localeMenuKeys)[number], string>
		locale: Locale
		links: readonly { locale: Locale; name: string; href: string }[]
	} = $props()
</script>

<Menu>
	<MenuTrigger>
		{#snippet child({ props })}
			<Button
				{...props}
				variant="ghost"
				aria-label={`${messages['site.language']}: ${locale.toUpperCase()}`}
			>
				<GlobeIcon aria-hidden="true" class="size-4.5" />
				<span aria-hidden="true">{locale.toUpperCase()}</span>
				<ChevronDownIcon aria-hidden="true" class="size-4" />
			</Button>
		{/snippet}
	</MenuTrigger>
	<MenuContent align="end" sideOffset={8} label={messages['site.language']} class="w-56">
		{#each links as link (link.locale)}
			<MenuItem href={link.href} role="menuitemradio" checked={link.locale === locale}>
				{link.name}
			</MenuItem>
		{/each}
	</MenuContent>
</Menu>
