import { expect, test, type Page } from '@playwright/test'
import sharp from 'sharp'

import { credentialsFactory } from './setup/factories'
import { register } from './setup/helpers'

/* Signs up through the plain form, in a context of its own address so the registration limit holds. */
async function registerWithoutScript(plain: Page) {
	const testUser = credentialsFactory.build()
	await plain.goto('/signup')
	await plain.getByLabel('Username').fill(testUser.username)
	await plain.getByLabel('Password', { exact: true }).fill(testUser.password)
	await plain.getByLabel('Repeat password', { exact: true }).fill(testUser.password)
	await plain.getByRole('button', { name: 'Create account', exact: true }).click()
	await expect(plain).toHaveURL(/\/welcome\/name$/u)
}

test.describe('account', () => {
	// oxlint-disable-next-line eslint/max-statements
	test('register, sign out, sign in, edit profile and delete account', async ({
		page,
		baseURL,
	}) => {
		// Fail on any external browser request: the local suite must stay offline.
		await page.route('**/*', async (route) => {
			// oxlint-disable-next-line typescript/no-non-null-assertion
			expect(new URL(route.request().url()).origin).toBe(new URL(baseURL!).origin)
			await route.continue()
		})
		const testUser = credentialsFactory.build({ displayName: 'Test user' })
		await register(page, testUser)
		await page.getByRole('button', { name: 'Skip setup' }).click()
		await expect(
			page.getByRole('heading', { name: 'Start your feed with subscriptions' }),
		).toBeVisible()
		await page.getByRole('button', { name: 'Account menu' }).click()
		await page.getByRole('menuitem', { name: 'Sign out' }).click()
		await expect(page.getByRole('button', { name: 'Account menu' })).toHaveCount(0)
		await page.goto('/account')
		await expect(page).toHaveURL(/\/signin\?next=%2Faccount$/u)
		await page.getByLabel('Username').fill(testUser.username)
		await page.getByLabel('Password').and(page.locator('input')).fill(testUser.password)
		await page.getByRole('button', { name: 'Sign in', exact: true }).click()
		await expect(page.getByRole('button', { name: 'Account menu' })).toBeVisible()
		await page.goto('/account')
		await page.getByLabel('Display name').fill(testUser.displayName)
		await page.getByRole('button', { name: 'Save profile' }).click()
		// The page has other live regions (the theme switch's hint); pick the form's message.
		await expect(page).toHaveURL(/\/account\?saved=profile$/u)
		await expect(page.getByRole('status').filter({ hasText: 'Changes saved.' })).toBeVisible()
		await page.reload()
		await expect(page.getByLabel('Display name')).toHaveValue(testUser.displayName)
		// With script the Player tab saves in place through the API; the page never posts.
		await page.goto('/account/player')
		await page
			.getByRole('combobox', { name: 'Preferred quality', exact: true })
			.selectOption('720p')
		await page.getByRole('button', { name: 'Save player settings' }).click()
		await expect(page.getByRole('status').filter({ hasText: 'Changes saved.' })).toBeVisible()
		await expect(page).toHaveURL(/\/account\/player$/u)
		await page.reload()
		await expect(
			page.getByRole('combobox', { name: 'Preferred quality', exact: true }),
		).toHaveValue('720p')
		await page.getByRole('link', { name: 'Security', exact: true }).click()
		// The reveal button swaps one field's type, keeps its value and never submits the form.
		await expect(page).toHaveURL(/\/account\/security$/u)

		const currentPassword = page.locator('input#currentPassword')
		const newPassword = page.locator('input#newPassword')
		await currentPassword.fill(testUser.password)
		await newPassword.fill(`${testUser.password}-new`)

		const revealNewPassword = page
			.locator('[data-slot="input-group"]')
			.filter({ has: newPassword })
			.getByRole('button', { name: 'Show password' })

		await revealNewPassword.click()
		await expect(newPassword).toHaveAttribute('type', 'text')
		await expect(newPassword).toHaveValue(`${testUser.password}-new`)
		await expect(newPassword).toBeFocused()
		await expect(currentPassword).toHaveAttribute('type', 'password')
		await expect(currentPassword).toHaveValue(testUser.password)

		await page
			.locator('[data-slot="input-group"]')
			.filter({ has: newPassword })
			.getByRole('button', { name: 'Hide password' })
			.click()
		await expect(newPassword).toHaveAttribute('type', 'password')
		await expect(newPassword).toHaveValue(`${testUser.password}-new`)
		await expect(page).toHaveURL(/\/account\/security$/u)
		await page.getByRole('button', { name: 'Delete account…', exact: true }).click()
		const dialog = page.getByRole('dialog', { name: 'Delete account permanently?' })
		await expect(dialog).toBeVisible()
		await dialog.getByLabel('Password').and(dialog.locator('input')).fill(testUser.password)
		await dialog.getByRole('button', { name: 'Show password' }).click()
		await expect(dialog.getByLabel('Password').and(dialog.locator('input'))).toHaveAttribute(
			'type',
			'text',
		)
		await dialog.getByLabel('to confirm').fill(testUser.username)
		await dialog.getByRole('button', { name: 'Delete permanently' }).click()
		await expect(
			page.getByRole('status').filter({ hasText: 'Your account has been deleted.' }),
		).toHaveText('Your account has been deleted.')
		await expect(page.getByRole('button', { name: 'Account menu' })).toHaveCount(0)
		await page.goto('/signin')
		await page.getByLabel('Username').fill(testUser.username)
		await page.getByLabel('Password').and(page.locator('input')).fill(testUser.password)
		await page.getByRole('button', { name: 'Sign in', exact: true }).click()
		await expect(page.getByText('Wrong username or password.', { exact: true })).toBeVisible()
		await expect(page.getByRole('button', { name: 'Account menu' })).toHaveCount(0)
	})

	// oxlint-disable-next-line eslint/max-statements
	test('sign-up and every settings form work with JavaScript off', async ({ browser, baseURL }) => {
		// Registration is limited to three per address, and this test spends two of them: it brings its own.
		const context = await browser.newContext({
			javaScriptEnabled: false,
			baseURL,
			extraHTTPHeaders: { 'x-forwarded-for': '10.99.0.1' },
		})

		const plain = await context.newPage()
		const testUser = credentialsFactory.build()
		const newPassword = `${testUser.password}-new`

		// Sign-up: a refusal renders the form again with the username and without the passwords.
		await plain.goto('/signup')
		await plain.getByLabel('Username').fill(testUser.username)
		await plain.getByLabel('Password', { exact: true }).fill(testUser.password)
		await plain.getByLabel('Repeat password', { exact: true }).fill(`${testUser.password}-typo`)
		await plain.getByRole('button', { name: 'Create account', exact: true }).click()
		await expect(plain.getByText('Passwords don’t match.')).toBeVisible()
		await expect(plain.getByLabel('Username')).toHaveValue(testUser.username)
		await expect(plain.getByLabel('Password', { exact: true })).toHaveValue('')
		await plain.getByLabel('Password', { exact: true }).fill(testUser.password)
		await plain.getByLabel('Repeat password', { exact: true }).fill(testUser.password)
		await plain.getByRole('button', { name: 'Try again', exact: true }).click()
		await expect(plain).toHaveURL(/\/welcome\/name$/u)

		// Profile: a refusal keeps what was typed; a save redirects and says so.
		await plain.goto('/account')
		await plain.getByLabel('Display name').fill('No Script')
		await plain.getByLabel('Email (optional)').fill(`${'a'.repeat(65)}@example.com`)
		await plain.getByRole('button', { name: 'Save profile' }).click()
		await expect(plain.getByRole('alert').filter({ hasText: 'email' })).toBeVisible()
		await expect(plain.getByLabel('Display name')).toHaveValue('No Script')
		await plain.getByLabel('Email (optional)').fill('')
		await plain.getByRole('button', { name: 'Save profile' }).click()
		await expect(plain).toHaveURL(/\/account\?saved=profile$/u)
		await expect(plain.getByText('Changes saved.')).toBeVisible()

		// Avatar: the plain file field uploads, and the picture can be removed again.
		const picture = await sharp({
			create: { width: 64, height: 64, channels: 3, background: '#e76f51' },
		})
			.png()
			.toBuffer()

		await plain
			.getByLabel('Choose a picture')
			.setInputFiles({ name: 'me.png', mimeType: 'image/png', buffer: picture })
		await plain.getByRole('button', { name: 'Upload picture' }).click()
		await expect(plain.getByText('Your uploaded picture.')).toBeVisible()
		await plain.getByRole('button', { name: 'Remove avatar' }).click()
		await expect(plain.getByText('Your initials stand in until you add a picture.')).toBeVisible()

		// Hidden content: "Unhide all" is a form.
		await plain.request.put('/api/hidden/videos/dQw4w9WgXcQ', {
			headers: { origin: baseURL ?? '' },
		})
		await plain.goto('/account/hidden')
		await plain.getByRole('button', { name: 'Unhide all' }).click()
		await expect(plain.getByText('No hidden videos')).toBeVisible()

		// Password: a confirmation that differs is refused in place; a change keeps this session.
		await plain.goto('/account/security')
		await plain.locator('input#currentPassword').fill(testUser.password)
		await plain.locator('input#newPassword').fill(newPassword)
		await plain.locator('input#confirmPassword').fill(`${newPassword}-typo`)
		await plain.getByRole('button', { name: 'Change password' }).click()
		await expect(plain.getByText('The new passwords do not match')).toBeVisible()
		await plain.locator('input#currentPassword').fill(testUser.password)
		await plain.locator('input#newPassword').fill(newPassword)
		await plain.locator('input#confirmPassword').fill(newPassword)
		await plain.getByRole('button', { name: 'Change password' }).click()
		await expect(plain).toHaveURL(/\/account\/security\?saved=password$/u)
		await expect(plain.getByText('Password changed.')).toBeVisible()

		// Delete: the dialog opens through its invoker command; a wrong password renders it open again.
		await plain.getByRole('button', { name: 'Delete account…', exact: true }).click()
		const dialog = plain.locator('dialog[open]')
		await expect(dialog).toHaveAccessibleDescription(
			'Your subscriptions, playlists, history and likes will be deleted.',
		)
		await dialog.locator('input[name=password]').fill(testUser.password)
		await dialog.locator('input[name=username]').fill(testUser.username)
		await dialog.getByRole('button', { name: 'Delete permanently' }).click()
		await expect(dialog.getByText('Password is incorrect')).toBeVisible()
		await dialog.locator('input[name=password]').fill(newPassword)
		await dialog.getByRole('button', { name: 'Delete permanently' }).click()
		await expect(plain.getByText('Your account has been deleted.')).toBeVisible()
		await plain.goto('/account')
		await expect(plain).toHaveURL(/\/signin\?next=%2Faccount$/u)
		await context.close()
	})

	test('player settings save with JavaScript off', async ({ browser, baseURL }) => {
		const context = await browser.newContext({
			javaScriptEnabled: false,
			baseURL,
			extraHTTPHeaders: { 'x-forwarded-for': '10.99.0.2' },
		})

		const plain = await context.newPage()
		await registerWithoutScript(plain)

		// The sliders need script, so selects stand in for them; the form posts to its own page.
		const quality = plain.getByRole('combobox', { name: 'Preferred quality', exact: true })
		const seekStep = plain.getByRole('combobox', { name: 'Arrow key skip' })
		const minimumQuality = plain.getByRole('combobox', { name: 'Minimum offered quality' })
		const diagnostics = plain.getByRole('checkbox', { name: 'Send playback diagnostics' })
		const shortcuts = plain.getByRole('checkbox', { name: 'Keyboard shortcuts' })
		const save = plain.getByRole('button', { name: 'Save player settings' })

		await plain.goto('/account/player')
		await quality.selectOption('1080p')
		await seekStep.selectOption('30')
		await minimumQuality.selectOption('480p')
		await diagnostics.check()
		await shortcuts.uncheck()
		await save.click()
		await expect(plain).toHaveURL(/\/account\/player\?saved=player$/u)
		await expect(plain.getByText('Changes saved.')).toBeVisible()
		await plain.goto('/account/player')
		await expect(quality).toHaveValue('1080p')
		await expect(seekStep).toHaveValue('30')
		await expect(minimumQuality).toHaveValue('480p')
		await expect(diagnostics).toBeChecked()
		await expect(shortcuts).not.toBeChecked()

		// An unchecked box posts its hidden 'false'.
		await diagnostics.uncheck()
		await save.click()
		await expect(plain).toHaveURL(/\/account\/player\?saved=player$/u)
		await expect(diagnostics).not.toBeChecked()
		await expect(quality).toHaveValue('1080p')
		await context.close()
	})

	test('the keyboard reaches every settings tab with JavaScript off', async ({
		browser,
		baseURL,
	}) => {
		// On a phone the settings pages are link tabs, which arrow keys only move between with script.
		const context = await browser.newContext({
			javaScriptEnabled: false,
			baseURL,
			viewport: { width: 390, height: 844 },
			extraHTTPHeaders: { 'x-forwarded-for': '10.99.0.4' },
		})

		const plain = await context.newPage()
		await registerWithoutScript(plain)
		await plain.goto('/account/player')
		const settingsTabs = plain.getByRole('tablist', { name: 'Settings' }).getByRole('tab')
		await settingsTabs.first().focus()
		await plain.keyboard.press('Tab')
		await expect(settingsTabs.nth(1)).toBeFocused()
		await context.close()
	})

	test('sign-out works with JavaScript off', async ({ browser, baseURL }) => {
		const context = await browser.newContext({
			javaScriptEnabled: false,
			baseURL,
			extraHTTPHeaders: { 'x-forwarded-for': '10.99.0.3' },
		})

		const plain = await context.newPage()
		await registerWithoutScript(plain)

		// The account menu needs script; the header's form signs out instead.
		await plain.getByRole('button', { name: 'Sign out' }).click()
		await expect(plain).toHaveURL(`${baseURL}/`)
		await expect(plain.getByRole('button', { name: 'Account menu' })).toHaveCount(0)
		await plain.goto('/account')
		await expect(plain).toHaveURL(/\/signin\?next=%2Faccount$/u)
		await context.close()
	})
})

// Not covered until the app has them: invites and first-user admin (AUTH-4 #67).
