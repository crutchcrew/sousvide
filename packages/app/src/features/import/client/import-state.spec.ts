import { describe, expect, it } from 'bun:test'

import type { ImportPreview } from '#/lib/imports'
import { exactText } from '#/lib/plural'
import { inLocale } from '#tests/helpers/locale'
import { importMessages } from '#tests/helpers/messages'

import {
	countText,
	formatSize,
	foundSections,
	importLabel,
	initialSelection,
	needsPacking,
	reportLine,
	uploadName,
} from './import-state'

function preview(subscriptions: number, playlists: number, history: number): ImportPreview {
	return { format: 'Invidious', counts: { subscriptions, playlists, history }, errors: [] }
}

describe('import state', () => {
	describe('found data', () => {
		it('offers only the kinds with a count above zero, in a fixed order', () => {
			expect(foundSections(preview(3, 0, 5))).toEqual(['subscriptions', 'history'])
			expect(foundSections(preview(0, 2, 0))).toEqual(['playlists'])
			expect(foundSections(preview(0, 0, 0))).toEqual([])
		})

		it('starts with everything found selected, rebuilt from each file', () => {
			expect(initialSelection(preview(1, 1, 1))).toEqual(['subscriptions', 'playlists', 'history'])
			expect(initialSelection(preview(0, 0, 7))).toEqual(['history'])
		})

		it.each([
			['subscriptions', 142, '142 channels'],
			['subscriptions', 1, '1 channel'],
			['playlists', 7, '7 playlists'],
			['playlists', 1, '1 playlist'],
			['history', 2310, '2,310 videos'],
			['history', 1, '1 video'],
		] as const)('writes %s × %i as %s', (section, count, text) => {
			expect(countText(section, count, importMessages())).toBe(text)
		})

		it.each([
			['en', 1, 'Watch history includes 1 saved position.'],
			['en', 1234, 'Watch history includes 1,234 saved positions.'],
			['ar', 3, 'يتضمن سجل المشاهدة 3 مواضع محفوظة.'],
			['ar', 11, 'يتضمن سجل المشاهدة 11 موضعًا محفوظًا.'],
			['ar', 1234, 'يتضمن سجل المشاهدة 1,234 موضعًا محفوظًا.'],
		])('writes the saved positions in %s: %i', (locale, count, text) => {
			expect(exactText(inLocale(locale, importMessages).positions, count)).toBe(text)
		})
	})

	describe('the action', () => {
		it('names the one kind in a single-kind file, and says "selected" for several', () => {
			expect(importLabel(['subscriptions'])).toBe('Import subscriptions')
			expect(importLabel(['playlists'])).toBe('Import playlists')
			expect(importLabel(['history'])).toBe('Import watch history')
			expect(importLabel(['subscriptions', 'history'])).toBe('Import selected')
		})

		it('reports each kind as added, already there and skipped', () => {
			expect(reportLine({ added: 133, existing: 6, skipped: 3 }, importMessages())).toBe(
				'133 added · 6 already there · 3 skipped',
			)
		})
	})

	describe('the upload', () => {
		it.each([
			[['subscriptions.csv'], true],
			[['Watch-History.json'], true],
			[['takeout.zip'], false],
			[['export.json'], false],
			[['subscriptions.opml'], false],
			[['newpipe.db'], false],
			[['a.json', 'b.json'], true],
			[['subscriptions.csv', 'Cooking-videos.csv'], true],
		])('packs %j: %s', (names, packed) => {
			expect(needsPacking(names.map((name) => ({ name })))).toBe(packed)
		})

		it('names one file by its name and several by how many', () => {
			expect(uploadName([{ name: 'takeout.zip' }], importMessages())).toBe('takeout.zip')
			expect(
				uploadName([{ name: 'a.csv' }, { name: 'b.csv' }, { name: 'c.csv' }], importMessages()),
			).toBe('3 files')
		})

		it('formats sizes', () => {
			expect(formatSize(100, 'en')).toBe('1 kB')
			expect(formatSize(12 * 1024, 'en')).toBe('12 kB')
			expect(formatSize(3 * 1024 * 1024, 'en')).toBe('3 MB')
			expect(formatSize(3 * 1024 * 1024, 'ru')).toMatch(/^3\sМБ$/u)
		})
	})
})
