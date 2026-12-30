<script lang="ts">
	import { Button } from '@sousvide/ui/button'

	/** A time and its date as the page shows it, written on the server in the viewer's language and time zone. */
	interface Moment {
		at: string
		date: string
	}

	interface ConnectedApp {
		id: string
		label: string
		scopes: string[]
		created: Moment
		lastUsed: Moment
	}

	let { apps }: { apps: ConnectedApp[] } = $props()

	let removed = $state<string[]>([])

	let pending = $state(false)

	let message = $state('')

	const visible = $derived(apps.filter((app) => !removed.includes(app.id)))

	async function revoke(id: string) {
		pending = true
		message = ''

		try {
			const response = await fetch(`/api/account/tokens/${encodeURIComponent(id)}`, {
				method: 'DELETE',
			})

			if (!response.ok) {
				message = 'Could not revoke access. Try again.'

				return
			}

			removed = id === 'all' ? apps.map((app) => app.id) : [...removed, id]
			message = id === 'all' ? 'All connected apps signed out.' : 'App access revoked.'
		} catch {
			message = 'Could not reach the server. Try again.'
		} finally {
			pending = false
		}
	}
</script>

<section aria-labelledby="connected-apps-heading" class="flex flex-col gap-3">
	<h2 id="connected-apps-heading" class="text-body-lg font-medium">Connected apps</h2>
	<p class="text-body text-muted-foreground">Changing your password signs out connected apps.</p>
	{#each visible as app (app.id)}
		<div class="flex flex-wrap items-center justify-between gap-3 border-b border-border py-3">
			<div class="min-w-0 flex-1">
				<p class="text-body font-medium break-words">{app.label}</p>
				<p class="text-body break-all text-muted-foreground">{app.scopes.join(', ')}</p>
				<p class="text-body text-muted-foreground">
					Created <time datetime={app.created.at}>{app.created.date}</time>
					· Last used
					<time datetime={app.lastUsed.at}>{app.lastUsed.date}</time>
				</p>
			</div>
			<Button
				variant="secondary"
				disabled={pending}
				onclick={() => revoke(app.id)}
				aria-label={`Revoke ${app.label}`}
			>
				Revoke
			</Button>
		</div>
	{:else}
		<p class="text-body text-muted-foreground">No connected apps.</p>
	{/each}
	{#if visible.length > 0}
		<div>
			<Button variant="secondary" disabled={pending} onclick={() => revoke('all')}>
				Revoke all
			</Button>
		</div>
	{/if}
	<p role="status" aria-live="polite" class="text-body empty:sr-only">{message}</p>
</section>
