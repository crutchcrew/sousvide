import { write } from 'bun'

import { expect, test } from '@playwright/test'

import { credentialsFactory } from './setup/factories'
import { register } from './setup/helpers'

/* An 8×8 PNG: the server re-encodes whatever it is given, so the picture itself doesn't matter. */
const PICTURE = Uint8Array.fromBase64(
	'iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAAEUlEQVR4nGM4YWSEFTEMLQkAc/tLAZi7j8gAAAAASUVORK5CYII=',
)

test.describe('welcome', () => {
	// Registration is limited to three per address, so each test registers from its own one (the server trusts this header from the test proxy).
	test.beforeEach(async ({ page }) => {
		const [first = 0, second = 0, third = 0] = crypto.getRandomValues(new Uint8Array(3))
		await page.setExtraHTTPHeaders({ 'x-forwarded-for': `10.${first}.${second}.${third}` })
	})

	test('the name saves on Continue, a chosen picture stays local until Continue uploads it, and Skip leaves the account alone', async ({
		page,
	}) => {
		await register(page, credentialsFactory.build())
		await expect(
			page.getByRole('heading', { name: 'Welcome. What should we call you?' }),
		).toBeVisible()

		// The name previews as typed, and only Continue saves it.
		await page.getByLabel('Display name').fill('  Ada   Lovelace ')
		await expect(page.getByText('You’ll appear as your display name')).toBeVisible()
		await page.getByRole('button', { name: 'Continue' }).click()
		await expect(page).toHaveURL(/\/welcome\/avatar$/u)
		await expect(page.getByRole('heading', { name: 'Add a picture' })).toBeVisible()

		// A chosen picture stays a local preview until it is saved; Skip leaves the account alone.
		const picture = test.info().outputPath('me.png')
		await write(picture, PICTURE)
		await page.locator('input[data-avatar-file]').setInputFiles(picture)
		await expect(
			page.getByText('Not saved yet. Press “Continue” to use this picture.'),
		).toBeVisible()
		await expect(page.locator('main [data-slot="avatar"] img')).toHaveAttribute('src', /^blob:/u)
		await page.getByRole('button', { name: 'Skip', exact: true }).click()
		await expect(page.getByRole('heading', { name: 'Bring your subscriptions' })).toBeVisible()
		await page.getByRole('link', { name: 'Back' }).click()
		await expect(page.locator('main [data-slot="avatar"] img')).toHaveCount(0)

		// Continue uploads the picture; it is the stored avatar afterwards.
		await page.locator('input[data-avatar-file]').setInputFiles(picture)
		await page.getByRole('button', { name: 'Continue' }).click()
		await expect(page).toHaveURL(/\/welcome\/import$/u)
		await page.getByRole('link', { name: 'Back' }).click()
		await expect(page.locator('main [data-slot="avatar"] img')).toHaveAttribute(
			'src',
			/\/avatars\//u,
		)

		// Leaving the import step untouched counts as skipped.
		await page.getByRole('button', { name: 'Continue' }).click()
		await expect(page.getByText('Drop your export file here')).toBeVisible()
		await page.getByRole('button', { name: 'Continue' }).click()
		await expect(page).toHaveURL(/\/welcome\/player$/u)
	})

	test('the step card opens up on a wide screen and stacks on a phone', async ({ page }) => {
		await register(page, credentialsFactory.build())
		const card = page.locator('section[aria-labelledby="welcome-title"]')
		const actions = page.getByRole('button', { name: 'Continue' }).locator('..')

		await page.setViewportSize({ width: 1280, height: 800 })
		await expect(card).toHaveCSS('padding-top', '28px')
		await expect(actions).toHaveCSS('flex-direction', 'row')

		await page.setViewportSize({ width: 390, height: 800 })
		await expect(card).toHaveCSS('padding-top', '20px')
		await expect(actions).toHaveCSS('flex-direction', 'column-reverse')
	})

	test('Choose a file on the import step reads the picked file there, without posting the step', async ({
		page,
	}) => {
		await register(page, credentialsFactory.build())
		await page.goto('/welcome/import')

		const exported = test.info().outputPath('export.json')
		await write(
			exported,
			JSON.stringify({ playlists: [{ title: 'Kept', videos: ['abcdefghijk'] }] }),
		)

		const chooser = page.waitForEvent('filechooser')
		await page.getByRole('button', { name: 'Choose a file' }).click()
		const picker = await chooser
		await picker.setFiles(exported)

		await expect(page.getByText(/^Invidious export · /u)).toBeVisible()
		await expect(page.getByText('1 playlist', { exact: true })).toBeVisible()
		await expect(page).toHaveURL(/\/welcome\/import$/u)

		// The component's other buttons belong to it too, not to the step's form.
		await page.getByRole('button', { name: 'Choose another file' }).click()
		await expect(page.getByText('Drop your export file here')).toBeVisible()
		await expect(page).toHaveURL(/\/welcome\/import$/u)
	})

	test('player and history are saved, finishing sets the marker and shows the summary, and the steps never open again', async ({
		page,
	}) => {
		await register(page, credentialsFactory.build())
		await page.goto('/welcome/player')

		await expect(page.getByRole('heading', { name: 'Playback defaults' })).toBeVisible()
		await page.getByLabel('Preferred quality').selectOption('720p')
		await page.getByRole('button', { name: 'Continue' }).click()

		await expect(page.getByRole('heading', { name: 'Recommendations and history' })).toBeVisible()
		await page.getByRole('checkbox', { name: /Watch History/u }).uncheck()
		await expect(page.getByRole('checkbox', { name: /Video watch progress/u })).toBeDisabled()
		await page.getByRole('button', { name: 'Finish setup' }).click()

		await expect(page).toHaveURL(/\/welcome\/done$/u)
		await expect(page.getByRole('heading', { name: /You’re all set/u })).toBeVisible()
		await expect(page.getByText('Saved', { exact: true })).toHaveCount(2)
		await expect(page.getByText('Not started', { exact: true })).toHaveCount(3)

		// The summary survives a reload, the steps do not open any more.
		await page.reload()
		await expect(page.getByRole('heading', { name: /You’re all set/u })).toBeVisible()
		await page.goto('/welcome/name')
		await expect(page).toHaveURL(/\/$/u)
		await page.goto('/welcome')
		await expect(page).toHaveURL(/\/$/u)

		await page.goto('/welcome/done')
		await page.getByRole('link', { name: 'Start watching' }).click()
		await expect(page).toHaveURL(/\/$/u)
	})

	test('Continue and Finish setup on the shown settings count as saved', async ({ page }) => {
		await register(page, credentialsFactory.build())
		await page.goto('/welcome/player')

		await expect(page.getByRole('heading', { name: 'Playback defaults' })).toBeVisible()
		await page.getByRole('button', { name: 'Continue' }).click()

		await expect(page.getByRole('heading', { name: 'Recommendations and history' })).toBeVisible()
		await page.getByRole('button', { name: 'Finish setup' }).click()

		await expect(page).toHaveURL(/\/welcome\/done$/u)
		await expect(page.getByText('Saved', { exact: true })).toHaveCount(2)
		await expect(page.getByText('Skipped', { exact: true })).toHaveCount(0)
	})

	test('Skip setup leaves at once and drops what was not saved', async ({ page }) => {
		await register(page, credentialsFactory.build())
		await page.getByLabel('Display name').fill('Never saved')
		await page.getByRole('button', { name: 'Skip setup' }).click()
		await expect(page).toHaveURL(/\/$/u)

		await page.goto('/account')
		await expect(page.getByLabel('Display name')).toHaveValue('')
		await page.goto('/welcome')
		await expect(page).toHaveURL(/\/$/u)
	})

	test('a reload mid-flow resumes at the first unfinished step, keeping what was saved', async ({
		page,
	}) => {
		const user = credentialsFactory.build()
		await register(page, user)
		await page.getByLabel('Display name').fill('Half way')
		await page.getByRole('button', { name: 'Continue' }).click()
		await expect(page.getByRole('heading', { name: 'Add a picture' })).toBeVisible()
		await page.getByRole('button', { name: 'Skip', exact: true }).click()
		await expect(page).toHaveURL(/\/welcome\/import$/u)

		// The bare address sends on to the first step without an outcome.
		await page.goto('/welcome')
		await expect(page).toHaveURL(/\/welcome\/import$/u)

		// So does the next sign-in; the saved name is still there.
		await page.context().clearCookies()
		await page.goto('/signin')
		await page.getByLabel('Username').fill(user.username)
		await page.getByLabel('Password').and(page.locator('input')).fill(user.password)
		await page.getByRole('button', { name: 'Sign in', exact: true }).click()
		await expect(page).toHaveURL(/\/welcome\/import$/u)
		await page.goto('/welcome/name')
		await expect(page.getByLabel('Display name')).toHaveValue('Half way')

		await page.goto('/welcome/player')
		await expect(page.getByRole('navigation', { name: 'Setup steps' })).toContainText('Saved')
		await expect(page.getByRole('navigation', { name: 'Setup steps' })).toContainText('Skipped')
	})

	test('an invalid name shows the server’s message in place, and a valid one saves', async ({
		page,
	}) => {
		await register(page, credentialsFactory.build())
		const name = page.getByLabel('Display name')

		// A bidirectional override is refused by the server, whatever the page thinks.
		await name.fill('Eve‮il')
		await page.getByRole('button', { name: 'Continue' }).click()

		await expect(page).toHaveURL(/\/welcome\/name$/u)
		await expect(page.getByRole('alert')).toContainText('without control characters')
		await expect(name).toHaveValue('Eve‮il')
		await expect(page.getByRole('navigation', { name: 'Setup steps' })).not.toContainText('Saved')

		await name.fill('Eve')
		await page.getByRole('button', { name: 'Continue' }).click()
		await expect(page.getByRole('heading', { name: 'Add a picture' })).toBeVisible()
		await expect(page.getByRole('navigation', { name: 'Setup steps' })).toContainText('Saved')
	})

	test('an address that is not a step goes back to the flow, and next survives every hop', async ({
		page,
	}) => {
		await register(page, credentialsFactory.build())
		await page.goto('/welcome/nowhere?next=%2Fplaylists')
		await expect(page).toHaveURL(/\/welcome\/name\?next=%2Fplaylists$/u)

		await page.getByRole('button', { name: 'Skip', exact: true }).click()
		await expect(page).toHaveURL(/\/welcome\/avatar\?next=%2Fplaylists$/u)
		await page.getByRole('link', { name: 'Back' }).click()
		await expect(page).toHaveURL(/\/welcome\/name\?next=%2Fplaylists$/u)
		await page.getByRole('button', { name: 'Skip setup' }).click()
		await expect(page).toHaveURL(/\/playlists$/u)
	})

	test('the whole flow works with JavaScript off', async ({ page, browser, baseURL }) => {
		await register(page, credentialsFactory.build())

		// Sign-up without script is in account.spec.ts; this is everything after it.
		const context = await browser.newContext({
			javaScriptEnabled: false,
			storageState: await page.context().storageState(),
			baseURL,
		})

		const plain = await context.newPage()
		await plain.goto('/welcome')
		await expect(plain).toHaveURL(/\/welcome\/name$/u)

		// Name saves; Enter in the field presses Continue, not Skip.
		await plain.getByLabel('Display name').fill('No Script')
		await plain.getByLabel('Display name').press('Enter')
		await expect(plain).toHaveURL(/\/welcome\/avatar$/u)

		// Skip, Skip, then the player's native select and the last step.
		await plain.getByRole('button', { name: 'Skip', exact: true }).click()
		await expect(plain).toHaveURL(/\/welcome\/import$/u)
		await plain.getByRole('button', { name: 'Skip', exact: true }).click()
		await expect(plain).toHaveURL(/\/welcome\/player$/u)
		await plain.getByLabel('Arrow-key skip (no script)').selectOption('30')
		await plain.getByRole('button', { name: 'Continue' }).click()
		await expect(plain).toHaveURL(/\/welcome\/recommendations$/u)
		await plain.getByRole('checkbox', { name: /Live Streams/u }).check()
		await plain.getByRole('button', { name: 'Finish setup' }).click()

		await expect(plain).toHaveURL(/\/welcome\/done$/u)
		await expect(plain.getByRole('heading', { name: 'You’re all set, No Script' })).toBeVisible()
		await expect(plain.getByText('Saved', { exact: true })).toHaveCount(3)
		await expect(plain.getByText('Skipped', { exact: true })).toHaveCount(2)
		await context.close()
	})
})
