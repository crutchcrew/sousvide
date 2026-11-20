import { describe, expect, it } from 'bun:test'

import {
	avatarFileProblem,
	barCaption,
	displayOf,
	namePreview,
	normalizedName,
	railStatus,
	stepSummary,
	type StepOutcomes,
} from './welcome-steps'

describe('welcome steps', () => {
	describe('steps', () => {
		it('shows the current step as current and every other as what happened to it', () => {
			const outcomes: StepOutcomes = { name: 'saved', avatar: 'skipped' }

			expect(
				(['name', 'avatar', 'import', 'player'] as const).map((step) =>
					displayOf(step, 'import', outcomes),
				),
			).toEqual(['saved', 'skipped', 'current', 'todo'])
		})

		it('reserves a status line for every state and leaves it blank for a step not started', () => {
			expect(railStatus('current')).toBe('In progress')
			expect(railStatus('saved')).toBe('Saved')
			expect(railStatus('skipped')).toBe('Skipped')
			expect(railStatus('todo')).toBe('')
		})

		it('describes a step for a screen reader and the narrow bar by its place', () => {
			expect(stepSummary('avatar', 'skipped')).toBe('Step 2, Avatar: skipped')
			expect(stepSummary('player', 'todo')).toBe('Step 4, Player: not started')
			expect(barCaption('avatar')).toBe('Step 2 of 5 · Avatar')
		})
	})

	describe('display name', () => {
		it('trims and collapses whitespace like the server does', () => {
			expect(normalizedName('  Ada   Lovelace ')).toBe('Ada Lovelace')
		})

		it('previews the username while blank and the trimmed name once typed', () => {
			expect(namePreview('ada_l', '')).toEqual({
				name: 'ada_l',
				note: 'You’ll appear as ada_l (your username)',
				initialSource: 'ada_l',
			})
			expect(namePreview('ada_l', '  Ada  Lovelace ')).toEqual({
				name: 'Ada Lovelace',
				note: 'You’ll appear as your display name',
				initialSource: 'Ada Lovelace',
			})
			expect(namePreview('ada_l', '   ').name).toBe('ada_l')
		})
	})

	describe('avatar', () => {
		it.each([
			['image/png', 1024, null],
			['image/avif', 2 * 1024 * 1024, null],
			['image/svg+xml', 10, 'Use a JPEG, PNG, WebP, GIF or AVIF image.'],
			['application/pdf', 10, 'Use a JPEG, PNG, WebP, GIF or AVIF image.'],
			['image/jpeg', 2 * 1024 * 1024 + 1, 'That picture is over 2 MB. Choose a smaller one.'],
		])('checks a %s of %i bytes', (type, size, problem) => {
			expect(avatarFileProblem({ type, size })).toBe(problem)
		})
	})
})
