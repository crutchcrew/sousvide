<!--
  Stands in for a feed while the user's import is still warming it (`warmingProgress` on the
  server). Polls `/api/imports/status` and re-renders the page once the import is done.
-->
<script lang="ts">
	import { navigate } from 'astro:transitions/client'
	import { onMount } from 'svelte'
	import * as v from 'valibot'

	import type { ImportProgress } from '#/lib/imports'

	import WarmingProgress from './warming-progress.svelte'

	const POLL_MS = 1500

	const progressSchema = v.variant('phase', [
		v.object({ phase: v.literal('channels'), done: v.number(), total: v.number() }),
		v.object({ phase: v.literal('feed') }),
	]) satisfies v.GenericSchema<unknown, ImportProgress>

	/* `GET /api/imports/status`: the running import's progress, or `null` once feeds are ready. */
	const statusSchema = v.object({ progress: v.nullable(progressSchema) })

	let { progress: initial, locale }: { progress: ImportProgress; locale: string } = $props()

	// svelte-ignore state_referenced_locally
	let progress = $state(initial)

	onMount(() => {
		let timer: ReturnType<typeof setTimeout>
		let active = true

		async function poll() {
			try {
				const response = await fetch('/api/imports/status')
				const status = v.safeParse(statusSchema, response.ok ? await response.json() : null)

				if (!active) {
					return
				}

				if (status.success && status.output.progress === null) {
					navigate(location.pathname + location.search, { history: 'replace' })

					return
				}

				if (status.success && status.output.progress) {
					// oxlint-disable-next-line eslint/prefer-destructuring
					progress = status.output.progress
				}
			} catch {
				// Offline for a moment: keep polling.
			}

			if (active) {
				timer = setTimeout(poll, POLL_MS)
			}
		}

		timer = setTimeout(poll, POLL_MS)

		return () => {
			active = false
			clearTimeout(timer)
		}
	})
</script>

<section
	aria-live="polite"
	class="w-full max-w-172 space-y-3 rounded-2xl border border-border p-5 md:px-10 md:py-6"
>
	<div>
		<h2 class="text-heading">Import is in progress</h2>
		<p class="text-muted-foreground">
			Fetching your subscriptions so your feed loads fast. This page updates on its own when it’s
			ready.
		</p>
	</div>
	<WarmingProgress {progress} {locale} />
</section>
