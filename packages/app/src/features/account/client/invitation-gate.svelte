<!--
	The first screen of an invite-only instance: the code, checked without being spent. The form posts
	to the sign-up page with the `invitation` intent, so it works with script off; script adds the six
	cells, the paste of a whole link or a legacy token, and the check of a linked code. The wait after
	too many tries comes from the server.
-->
<script lang="ts">
	import { LoaderCircleIcon } from '@lucide/svelte'
	import { Button } from '@sousvide/ui/button'
	import { onDestroy, onMount, tick } from 'svelte'

	import { parseInvitation } from '#/lib/invitation-code'
	import { GENERIC_SIGNUP_ERROR } from '#/lib/signup-errors'

	import InvitationCodeInput from './invitation-code-input.svelte'
	import { waitText } from './wait-text'

	interface Props {
		/** Where the form posts: the sign-up page, with the page the visitor was headed to. */
		action: string
		next: string
		/** The address carried an invitation: start on "checking" instead of flashing an empty gate. */
		linked: boolean
		/** How the page answered the last check: a code from `SIGNUP_ERRORS`, or null. */
		error: string | null
		/** The page's language, for the wait. */
		locale: string
		/** The wait the server asked for, in seconds, when `error` is `RATE_LIMITED`. */
		retryAfter: number | null
	}

	let { action, next, linked, error, retryAfter: wait, locale }: Props = $props()

	const id = $props.id()

	type Status = 'rest' | 'partial' | 'checking' | 'invalid' | 'limited' | 'error'

	let status = $state<Status>(initialStatus())

	let code = $state('')

	/* A link or a legacy token to check instead of the six letters; it is never shown in the field. */
	let pasted = $state('')

	let notice = $state('')

	// The fallback only covers a proxy that strips the header.
	const retryAfter = $derived(wait ?? 60)

	let form = $state<HTMLFormElement>()

	let unlock = 0

	const checking = $derived(status === 'checking')

	const locked = $derived(status === 'limited')

	function initialStatus(): Status {
		if (error === 'INVITE_INVALID') {
			return 'invalid'
		}

		if (error === 'RATE_LIMITED') {
			return 'limited'
		}

		if (error !== null) {
			return 'error'
		}

		return linked ? 'checking' : 'rest'
	}

	async function focusCode() {
		await tick()
		document.querySelector<HTMLElement>(`[id="${id}-code"]`)?.focus()
	}

	/* Posts the form to the page, which answers with the registration form or with this gate and a problem. */
	async function check(input: string) {
		pasted = input
		status = 'checking'
		notice = ''
		await tick()
		form?.submit()
	}

	async function submit(event: SubmitEvent) {
		if (checking || locked) {
			event.preventDefault()
		} else if (code.length < 6) {
			event.preventDefault()
			status = 'partial'
			await focusCode()
		} else {
			status = 'checking'
		}
	}

	/* A short code fills the cells; a legacy token is checked without being shown. */
	async function onpastecode(input: string) {
		const parsed = parseInvitation(input)

		if (parsed?.kind === 'short') {
			const { code: letters } = parsed
			code = letters
			await check('')
		} else if (parsed?.kind === 'legacy') {
			code = ''
			await check(parsed.token)
		}
	}

	function edited() {
		if (status !== 'rest' && !checking && !locked) {
			status = 'rest'
		}
	}

	/* Read a linked code once, then take it out of the address bar and history. */
	onMount(async () => {
		if (locked) {
			unlock = Number(
				setTimeout(() => {
					status = 'rest'
				}, retryAfter * 1000),
			)
		}

		if (error !== null) {
			await focusCode()

			return
		}

		const params = new URLSearchParams(location.search)
		const linkedCode = params.get('invitation') ?? params.get('invite')

		if (linkedCode === null) {
			return
		}

		params.delete('invitation')
		params.delete('invite')
		const query = params.size > 0 ? `?${params}` : ''
		history.replaceState(history.state, '', `${location.pathname}${query}${location.hash}`)

		const parsed = parseInvitation(linkedCode)

		if (parsed?.kind === 'short') {
			const { code: letters } = parsed
			code = letters
			await check('')
		} else if (parsed?.kind === 'legacy') {
			await check(parsed.token)
		} else {
			// A partial or odd value opens the gate with whatever letters it holds, and checks nothing.
			const letters = linkedCode.replaceAll(/[\s-]/gu, '')
			code = /^[A-Za-z]{1,5}$/u.test(letters) ? letters.toUpperCase() : ''
			status = 'invalid'
			await focusCode()
		}
	})

	onDestroy(() => clearTimeout(unlock))
</script>

<svelte:window
	onpageshow={(event) => {
		if (event.persisted && checking) {
			status = 'rest'
		}
	}}
/>

<header class="flex flex-col gap-1.5 text-center">
	<h1 id="auth-title" class="m-0 text-page-title font-semibold">Join with an invitation</h1>
	<p class="m-0 text-body text-muted-foreground">
		This instance is invitation-only. Enter or paste the code from your invitation.
	</p>
</header>
<form
	bind:this={form}
	method="post"
	{action}
	data-astro-reload
	class="m-0 flex flex-col gap-4"
	novalidate
	onsubmit={submit}
>
	<input type="hidden" name="intent" value="invitation" />
	<input type="hidden" name="next" value={next} />
	<div class="flex flex-col gap-1.5">
		<label for="{id}-code" class="text-label">Invitation code</label>
		<InvitationCodeInput
			id="{id}-code"
			name={pasted === '' ? 'code' : undefined}
			bind:value={code}
			readonly={checking || locked}
			busy={checking}
			invalid={status === 'invalid' || status === 'partial'}
			describedby="{id}-help {id}-error"
			{onpastecode}
			onnotice={(message) => (notice = message)}
			onedit={edited}
		/>
		<p id="{id}-help" class="m-0 text-field-note text-muted-foreground">
			6 letters. Capitals don’t matter. You can also paste the whole link.
		</p>
		<div id="{id}-error" aria-live="assertive">
			{#if status === 'partial'}
				<p class="m-0 text-field-note font-medium text-destructive">
					Enter all 6 letters. You’ve entered {code.length}.
				</p>
			{:else if status === 'invalid'}
				<p class="m-0 text-field-note font-medium text-destructive">
					That code didn’t work.
					<span class="font-normal">
						It may be wrong, already used or expired. Check it, or ask whoever invited you for a new
						one.
					</span>
				</p>
			{:else if status === 'limited'}
				<p class="m-0 text-field-note font-medium text-destructive">
					Please wait {waitText(retryAfter, locale)} before checking another invitation.
				</p>
			{:else if status === 'error'}
				<p class="m-0 text-field-note font-medium text-destructive">{GENERIC_SIGNUP_ERROR}</p>
			{:else if notice !== ''}
				<p class="m-0 text-field-note text-muted-foreground">{notice}</p>
			{/if}
		</div>
	</div>
	{#if pasted !== ''}
		<input type="hidden" name="code" value={pasted} />
	{/if}
	<span class="sr-only" role="status">{checking ? 'Checking your invitation…' : ''}</span>
	<Button type="submit" size="lg" class="w-full" disabled={checking || locked}>
		{#if checking}
			<LoaderCircleIcon
				class="size-4.5 animate-spin motion-reduce:animate-none"
				aria-hidden="true"
			/>
			Checking…
		{:else if status === 'error'}
			Try again
		{:else}
			Continue
		{/if}
	</Button>
</form>
<p class="m-0 text-center text-body text-muted-foreground">
	No invitation? Ask instance administrator for an invite.
</p>
