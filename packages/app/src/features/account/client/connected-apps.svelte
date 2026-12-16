<script lang="ts">
	import { Button } from '@sousvide/ui/button'

	interface ConnectedApp {
		id: string
		label: string
		scopes: string[]
		createdAt: string
		lastUsedAt: string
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
					Created <time datetime={app.createdAt}>
						{new Date(app.createdAt).toLocaleDateString()}
					</time>
					· Last used
					<time datetime={app.lastUsedAt}>{new Date(app.lastUsedAt).toLocaleDateString()}</time>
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
