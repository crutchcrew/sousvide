<!--
  The list of keyboard shortcuts, opened with `?` or from the player settings. It shows the keys that
  work now: with the account's "Keyboard shortcuts" off, the character keys are left out.
-->
<script lang="ts">
	import { XIcon } from '@lucide/svelte'
	import {
		isCharacterKey,
		keyCaps,
		SHORTCUT_GROUPS,
		usesOptionKey,
		type Shortcut,
	} from '@sousvide/player'
	import { Button } from '@sousvide/ui/button'
	import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@sousvide/ui/dialog'

	let { shortcuts, characterKeys }: { shortcuts: readonly Shortcut[]; characterKeys: boolean } =
		$props()

	const id = $props.id()

	const option = usesOptionKey()

	let dialog: HTMLDialogElement | null = $state(null)

	/* The digits are ten keys with one meaning, so they show as a range. */
	function toRow({ label, keys }: Shortcut) {
		const working = keys.filter((key) => characterKeys || !isCharacterKey(key))

		return working.length > 2
			? { label, keys: [working[0] ?? '', working.at(-1) ?? ''], joiner: 'to' }
			: { label, keys: working, joiner: 'or' }
	}

	const groups = $derived(
		SHORTCUT_GROUPS.map((title) => ({
			title,
			rows: shortcuts
				.filter(({ group }) => group === title)
				.map((shortcut) => toRow(shortcut))
				.filter(({ keys }) => keys.length > 0),
		})).filter(({ rows }) => rows.length > 0),
	)

	/** Opens the dialog; closing it puts focus back on what has it now. */
	export function show(): void {
		dialog?.showModal()
	}
</script>

<Dialog bind:ref={dialog} size="lg">
	<DialogContent class="gap-4">
		<div class="flex items-center justify-between gap-4">
			<DialogTitle>Keyboard shortcuts</DialogTitle>
			<Button variant="ghost" icon size="sm" aria-label="Close" onclick={() => dialog?.close()}>
				<XIcon aria-hidden="true" class="size-5" />
			</Button>
		</div>
		{#if !characterKeys}
			<DialogDescription>
				Letter, number and punctuation keys are off in your player settings.
			</DialogDescription>
		{/if}
		{#each groups as { title, rows }, index (title)}
			<section aria-labelledby="{id}-{index}" class="flex flex-col gap-1">
				<h3 id="{id}-{index}" class="text-label text-muted-foreground">{title}</h3>
				<ul>
					{#each rows as { label, keys, joiner } (label)}
						<li class="flex min-h-8 items-center justify-between gap-4 text-body">
							<span>{label}</span>
							<span class="flex shrink-0 items-center gap-1.5 text-caption text-muted-foreground">
								{#each keys as key, at (key)}
									{#if at > 0}<span>{joiner}</span>{/if}
									<span class="flex items-center gap-1">
										{#each keyCaps(key, option) as cap (cap.text)}
											<kbd
												class="inline-flex h-6 min-w-6 items-center justify-center rounded-md bg-muted px-1.5 font-sans font-medium text-foreground"
											>
												{#if cap.name}
													<span aria-hidden="true">{cap.text}</span>
													<span class="sr-only">{cap.name}</span>
												{:else}
													{cap.text}
												{/if}
											</kbd>
										{/each}
									</span>
								{/each}
							</span>
						</li>
					{/each}
				</ul>
			</section>
		{/each}
	</DialogContent>
</Dialog>
