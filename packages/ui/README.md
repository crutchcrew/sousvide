# @sousvide/ui

Shared Astro and Svelte UI primitives, formatting helpers, and theme CSS.
The workspace package exports its raw `.astro`, `.svelte` and `.ts` files with no build step;
the consuming app compiles them.

Import components by their folder name; each folder's `index.ts` names its public parts:

```astro
---
import { Button } from '@sousvide/ui/button'
import { Dialog, DialogContent, DialogTitle } from '@sousvide/ui/dialog'
---

<Button>Continue</Button>
```

Helpers are imported from `@sousvide/ui/format`.

Cards and badges are component classes in `theme.css`, not components: `card` (with `card-plain`
for no edge), and `badge` with `badge-pill`, `badge-white`, `badge-red`, `badge-blue`,
`badge-green`, `badge-muted` and `badge-sm`. Utilities override them, so
`class="card flex p-4"` lays out a card. Their stories live in `src/styles/`.

The app's `src/main.css` imports Tailwind followed by `@sousvide/ui/theme.css`, which owns
the shared tokens, variants, utilities and global rules and scans the package's components.

Don't add `peerDependencies`: a workspace package that peers on `astro` makes Astro externalize
`astro` for SSR, and every dev page using `astro:assets` fails. The app provides Astro, Svelte
and Tailwind; they are only `devDependencies` here, for the package's checks and Astrobook site.

Each primitive lives in `src/components/<name>/` with its parts, for example `avatar/`:

| File                   | Holds                                                              |
| ---------------------- | ------------------------------------------------------------------ |
| `avatar.astro`         | The component (`.svelte` when it is interactive) and sibling parts |
| `avatar.css`           | A stylesheet the folder's parts share                              |
| `avatar.utils.ts`      | Pure helpers the component calls                                   |
| `avatar.component.ts`  | A custom element the component's markup upgrades                   |
| `avatar.example.astro` | The Astrobook example, drawn from typed props                      |
| `avatar.stories.ts`    | The Astrobook stories                                              |
| `index.ts`             | Named re-exports of the public parts, and nothing else             |

Public types the parts share live in `x.types.ts`, so `index.ts` can re-export them; the root
type check can't read types out of a `.svelte` file. Only `index.ts` files re-export;
family-private modules (menu, dialog and toggle group state) stay out of them. Inside a folder,
parts import each other by file; across folders they import the other folder's index
(`'../button'`). Shared code outside the folders lives in `src/lib/` (helpers) and `src/styles/`
(stylesheets several folders use). Package modules use relative imports and do not depend on app
modules or its `#/…` aliases.

## Styling

Components style themselves with plain CSS in their scoped `<style>` block, inside
`@layer components`, and express variants as data attributes:

```svelte
<button data-slot="button" data-variant={variant} class={['button', className]} {...rest}>

<style>
	@layer theme, base, components, utilities;

	@layer components {
		.button {
			height: calc(var(--spacing) * 9);
			background: var(--accent);
		}

		.button[data-variant='secondary'] {
			background: var(--surface-sunken);
		}
	}
</style>
```

- **Variants are data attributes** (`data-variant`, `data-size`, …), never class-name variants.
  A family's parts can follow their parent's attribute in CSS
  (`:global([data-slot='tabs'][data-variant='underline']) .tab`), which also works when Astro
  renders the parts outside the parent's Svelte tree.
- **The caller's `class` is appended as is** (`class={['button', className]}` in Svelte,
  `class:list={['card', className]}` in Astro). Its utilities live in the later `utilities` layer,
  so they override the component without class merging at runtime. A part a component paints on a
  pseudo-element (the button's fill on `::before`) is restyled through the custom properties the
  component documents (`[--fill:var(--success)]`). Every style block repeats the
  `@layer` order statement so a stylesheet that loads before Tailwind's can't reorder the layers.
- **Tokens are read with `var()`**: the color roles at `:root` (`var(--accent)`), and Tailwind's
  `@theme` values (`var(--spacing)`, `var(--text-label)`, `var(--radius-xl)`), which Tailwind
  emits once something references them. `@theme inline` tokens are never emitted, so components
  can't read them; `conventions.spec.ts` fails on any token a stylesheet reads but nothing emits.
- **No `@apply`.** Each `@apply` of a utility that uses Tailwind's internal properties (rings,
  borders, transforms) copies Tailwind's `@property` fallbacks into that component's stylesheet.
  `@variant tablet { … }` and `--theme(…)` are fine: they compile away.
- **Only the theme palette exists.** `theme.css` clears Tailwind's colors and shadows, so
  `bg-red-600` or `shadow-sm` compile to nothing; use the roles (`bg-destructive`, `shadow-md`).
- Utilities are fine on a component's inner elements and in examples.

This was measured on the package (the component stylesheets plus the utilities and theme the app
scans from it, minified): plain scoped CSS is 12.0 kB gzip in total against 17.8 kB for the
previous utilities, `@apply` and `cva`/`tailwind-merge` mix, whose 109 duplicated `@property`
rules are gone, and each Svelte island that merged classes drops 9.9 kB gzip of
`cva`/`tailwind-merge`. For the button alone, data-attribute utilities
(`data-[variant=ghost]:hover:before:bg-hover`) compile to 2.0 kB gzip of CSS and put 1.8 kB of
class names on every rendered button; the scoped plain CSS is 0.7 kB with a two-class attribute.

From the repository root, `bun run check` formats, lints and type-checks the package (`astro check`
covers the `.astro` files and `svelte-check` the `.svelte` ones), and `bun run test` runs its
colocated unit tests, including the conventions above.

## Astrobook

Run `bun run dev` from `packages/ui/`, then
open <http://localhost:6006>. Astrobook discovers colocated `*.stories.ts` files in this
package's `src/components/`. It is a standalone static site: `bun run build:stories` builds it into
`dist/`, and `bun run preview` serves that build.

Each story renders in a frame with its title and description. On a story URL, `?scheme=light|dark` overrides
the color scheme. Story frames discard appearance-cookie writes, answer non-GET/HEAD fetches locally
with `{}`, prevent form submissions and non-fragment fixture navigation except Astrobook's
sidebar, and hide Astro's dev toolbar.

To add stories, colocate `x.example.astro` and `x.stories.ts` in the component folder. The
example takes typed props that say what to draw, usually the component's own props, derived with
`ComponentProps`, never a story-name switch:

```astro
---
import type { ComponentProps } from 'astro/types'

import Avatar from './avatar.astro'

type AvatarProps = ComponentProps<typeof Avatar>

interface Props {
	avatars: Omit<AvatarProps, 'size'>[]
	sizes?: NonNullable<AvatarProps['size']>[]
}

const { avatars, sizes = ['sm', 'md', 'lg'] } = Astro.props
---

<div class="flex flex-wrap items-center gap-6">
	{avatars.map((avatar) => sizes.map((size) => <Avatar {...avatar} size={size} />))}
</div>
```

Then `x.stories.ts` gives each story its args through `defineStories()`, which wraps it in the
frame:

```ts
import { defineStories } from '../../stories/define-stories'
import AvatarExample from './avatar.example.astro'

const { meta, story } = defineStories(AvatarExample)

export default meta

export const Fallback = story({
	title: 'Fallback',
	description: 'Without an image, initials sit on a gradient seeded from the name.',
	args: { avatars: [{ name: 'Alice Doe' }] },
})
```

Astrobook passes args as props and a story's `slots` as slot content (text, or components such as
Lucide icons), and `decorators` wrap it in fixture markup. If an interactive Svelte demo needs
state or snippet props, put it in a sibling `x.example.svelte` with the same props and render it
from the Astro example with `client:load`. One example and one stories file cover a folder's parts.
The theme leaves examples and stories out of the app's CSS; `src/stories/astrobook.css` adds them
back for the Astrobook site.

Use small deterministic local fixtures only; do not fetch data or import app modules or test
factories. Put image fixtures in `public/` or use data URIs so examples work independently of
the app and network. Components needing a player engine or session/database data should
demonstrate their primitives with fixture data.
