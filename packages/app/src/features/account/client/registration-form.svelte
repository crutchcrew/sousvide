<!--
	Username and password. The form posts to the sign-up page with the `register` intent; a refusal
	renders it again with the username and the problem, never the passwords. Script adds the checks
	before the post and the live requirement list.
-->
<script lang="ts">
	import { CheckIcon, LoaderCircleIcon } from '@lucide/svelte'
	import { Button } from '@sousvide/ui/button'
	import { Input } from '@sousvide/ui/input'
	import { tick, type ComponentProps } from 'svelte'

	import { SIGNUP_ERRORS, signupErrorMessage } from '#/lib/signup-errors'

	import { waitText } from './wait-text'

	type RevealLabels = Pick<ComponentProps<typeof Input>, 'showLabel' | 'hideLabel'>

	interface Props {
		/** Where the form posts: the sign-up page, with the page the visitor was headed to. */
		action: string
		next: string
		/** The username of a refused post, to show again. */
		initialUsername: string
		/** The accepted code, sent along in a hidden field. */
		invitation: string
		/** An invite-only instance shows the accepted badge and a way back to the gate. */
		invitationOnly: boolean
		/** Why the page refused the last post: a code from `SIGNUP_ERRORS`, or null. */
		error: string | null
		/** The wait the server asked for, in seconds, when `error` is `RATE_LIMITED`. */
		retryAfter: number | null
		signInHref: string
		/** The page's language, for the wait. */
		locale: string
		/** Name the buttons that show and hide each password, in the page's language. */
		passwordReveal: RevealLabels
		repeatPasswordReveal: RevealLabels
	}

	let {
		action,
		next,
		initialUsername,
		invitation,
		invitationOnly,
		error,
		retryAfter,
		signInHref,
		locale,
		passwordReveal,
		repeatPasswordReveal,
	}: Props = $props()

	const id = $props.id()

	type Field = 'username' | 'password' | 'repeatPassword'

	type FieldErrors = Partial<Record<Field, string>>

	// svelte-ignore state_referenced_locally
	let username = $state(initialUsername)

	let password = $state('')

	let repeatPassword = $state('')

	// svelte-ignore state_referenced_locally
	let fieldErrors = $state<FieldErrors>(refusedField())

	// svelte-ignore state_referenced_locally
	let formError = $state(refusedForm())

	let creating = $state(false)

	// svelte-ignore state_referenced_locally
	const failed = error !== null

	const USERNAME_PATTERN = /^[A-Za-z0-9_.]{3,30}$/u

	type RuleState = 'todo' | 'ok' | 'bad'

	/* A rule stays neutral until its field is touched, then reads met or not met. */
	function ruleState(touched: boolean, met: boolean): RuleState {
		if (!touched) {
			return 'todo'
		}

		return met ? 'ok' : 'bad'
	}

	const rules = $derived([
		{
			text: 'Username: 3–30 letters, numbers, _ or .',
			state: ruleState(username !== '', USERNAME_PATTERN.test(username)),
		},
		{
			text: 'Password: at least 8 characters',
			state: ruleState(password !== '', [...password].length >= 8),
		},
		{
			text: 'Password isn’t your username',
			state: ruleState(
				password !== '' && username !== '',
				password.toLowerCase() !== username.toLowerCase(),
			),
		},
		{
			text: 'Both passwords match',
			state: ruleState(repeatPassword !== '', repeatPassword === password),
		},
	])

	/* Which field an error from the server belongs under; the others go in the form-level alert. */
	function fieldOf(errorCode: string): Field | null {
		switch (errorCode) {
			case 'INVALID_USERNAME':
			case 'USERNAME_IS_ALREADY_TAKEN': {
				return 'username'
			}

			case 'PASSWORD_TOO_SHORT':
			case 'PASSWORD_TOO_LONG':
			case 'PASSWORD_IS_USERNAME':
			case 'PASSWORD_TOO_COMMON': {
				return 'password'
			}

			case 'PASSWORDS_DO_NOT_MATCH': {
				return 'repeatPassword'
			}

			default: {
				return null
			}
		}
	}

	function validate(): FieldErrors {
		const errors: FieldErrors = {}

		if (!USERNAME_PATTERN.test(username)) {
			errors.username = SIGNUP_ERRORS.INVALID_USERNAME
		}

		if ([...password].length < 8) {
			errors.password = SIGNUP_ERRORS.PASSWORD_TOO_SHORT
		} else if (password.toLowerCase() === username.toLowerCase()) {
			errors.password = SIGNUP_ERRORS.PASSWORD_IS_USERNAME
		}

		if (repeatPassword !== password) {
			errors.repeatPassword = SIGNUP_ERRORS.PASSWORDS_DO_NOT_MATCH
		}

		return errors
	}

	async function focusFirstError(errors: FieldErrors) {
		const first = (['username', 'password', 'repeatPassword'] as const).find(
			(field) => errors[field],
		)

		if (first) {
			await tick()
			document.querySelector<HTMLElement>(`[id="${id}-${first}"]`)?.focus()
		}
	}

	/* What the page refused, under the field it belongs to… */
	function refusedField(): FieldErrors {
		const field = error === null ? null : fieldOf(error)

		return field === null || error === null ? {} : { [field]: signupErrorMessage(error) }
	}

	/* …or in the form-level alert. */
	function refusedForm(): string {
		if (error === null || fieldOf(error) !== null) {
			return ''
		}

		return error === 'RATE_LIMITED' && retryAfter !== null
			? `Too many attempts. Wait ${waitText(retryAfter, locale)} and try again.`
			: signupErrorMessage(error)
	}

	/* Checked here first; a form that passes posts to the page, which answers with the next page or this one. */
	async function submit(event: SubmitEvent) {
		if (creating) {
			event.preventDefault()

			return
		}

		const errors = validate()
		fieldErrors = errors
		formError = ''

		if (Object.keys(errors).length > 0) {
			event.preventDefault()
			await focusFirstError(errors)

			return
		}

		creating = true
	}
</script>

<header class="flex flex-col gap-1.5 text-center">
	<h1 id="auth-title" class="m-0 text-page-title font-semibold">Create your account</h1>
	<p class="m-0 text-body text-muted-foreground">
		Pick a username and a password. You can add a name and picture next.
	</p>
</header>
{#if invitationOnly}
	<div class="flex items-center justify-between gap-2">
		<span
			class="inline-flex items-center gap-1 rounded-full bg-success-background px-2.5 py-0.5 text-label-sm text-success"
		>
			<CheckIcon class="size-3.5" aria-hidden="true" />
			Invitation accepted
		</span>
		<a
			href={action}
			class="rounded-sm text-label-sm text-muted-foreground outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring"
		>
			Use a different code
		</a>
	</div>
{/if}
<svelte:window
	onpageshow={(event) => {
		if (event.persisted) {
			creating = false
		}
	}}
/>
<form
	method="post"
	{action}
	data-astro-reload
	class="m-0 flex flex-col gap-4"
	novalidate
	onsubmit={submit}
>
	<input type="hidden" name="intent" value="register" />
	<input type="hidden" name="next" value={next} />
	{#if invitationOnly}
		<input type="hidden" name="invitation" value={invitation} />
	{/if}
	{#if formError !== ''}
		<p role="alert" class="m-0 text-field-note font-medium text-destructive">{formError}</p>
	{/if}
	<div class="flex flex-col gap-1.5">
		<label for="{id}-username" class="text-label">Username</label>
		<Input
			id="{id}-username"
			name="username"
			autocomplete="username"
			autocapitalize="none"
			spellcheck="false"
			required
			maxlength={30}
			bind:value={username}
			aria-invalid={fieldErrors.username ? 'true' : undefined}
			aria-describedby={fieldErrors.username ? `${id}-username-error` : undefined}
		/>
		{#if fieldErrors.username}
			<p
				id="{id}-username-error"
				role="alert"
				class="m-0 text-field-note font-medium text-destructive"
			>
				{fieldErrors.username}
			</p>
		{/if}
	</div>
	<div class="flex flex-col gap-1.5">
		<label for="{id}-password" class="text-label">Password</label>
		<Input
			id="{id}-password"
			name="password"
			type="password"
			{...passwordReveal}
			autocomplete="new-password"
			required
			bind:value={password}
			aria-invalid={fieldErrors.password ? 'true' : undefined}
			aria-describedby={fieldErrors.password ? `${id}-password-error` : undefined}
		/>
		{#if fieldErrors.password}
			<p
				id="{id}-password-error"
				role="alert"
				class="m-0 text-field-note font-medium text-destructive"
			>
				{fieldErrors.password}
			</p>
		{/if}
	</div>
	<div class="flex flex-col gap-1.5">
		<label for="{id}-repeatPassword" class="text-label">Repeat password</label>
		<Input
			id="{id}-repeatPassword"
			name="repeatPassword"
			type="password"
			{...repeatPasswordReveal}
			autocomplete="new-password"
			required
			bind:value={repeatPassword}
			aria-invalid={fieldErrors.repeatPassword ? 'true' : undefined}
			aria-describedby={fieldErrors.repeatPassword ? `${id}-repeatPassword-error` : undefined}
		/>
		{#if fieldErrors.repeatPassword}
			<p
				id="{id}-repeatPassword-error"
				role="alert"
				class="m-0 text-field-note font-medium text-destructive"
			>
				{fieldErrors.repeatPassword}
			</p>
		{/if}
	</div>
	<ul
		class="m-0 flex list-none flex-col gap-1 p-0 text-label-sm font-normal"
		aria-label="Requirements"
	>
		{#each rules as rule (rule.text)}
			<li
				data-state={rule.state}
				class="flex items-center gap-2 text-muted-foreground data-[state=bad]:text-destructive data-[state=ok]:text-foreground"
			>
				<span
					aria-hidden="true"
					class="grid size-3.5 flex-none place-content-center rounded-full border-[1.5px] border-check-edge in-data-[state=bad]:border-destructive in-data-[state=ok]:border-success in-data-[state=ok]:bg-success"
				>
					{#if rule.state === 'ok'}
						<CheckIcon class="size-2.5 text-success-foreground" strokeWidth={4} />
					{/if}
				</span>
				<span class="sr-only">
					{rule.state === 'ok' ? 'Met: ' : rule.state === 'bad' ? 'Not met: ' : ''}
				</span>
				{rule.text}
			</li>
		{/each}
	</ul>
	<Button type="submit" size="lg" class="w-full" disabled={creating}>
		{#if creating}
			<LoaderCircleIcon
				class="size-4.5 animate-spin motion-reduce:animate-none"
				aria-hidden="true"
			/>
			Creating account…
		{:else if failed}
			Try again
		{:else}
			Create account
		{/if}
	</Button>
</form>
<p class="m-0 text-center text-body text-muted-foreground">
	Already have an account?
	<a class="font-medium text-foreground hover:text-muted-foreground" href={signInHref}>Sign in</a>
</p>
