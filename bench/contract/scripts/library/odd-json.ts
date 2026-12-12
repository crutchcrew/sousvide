/*
 * `api:library` bodies `JSON.parse` takes and a strict JSON reader refuses (../odd-json.ts): lone
 * surrogates in the titles and descriptions the routes store and answer with, numbers past `f64`
 * where a schema checks them and where none does, and nesting deeper than 128 levels.
 */
import type { Step } from '../../lib/script'
import { HIGH, LOW, lone, nested, raw } from '../odd-json'
import { MINE, WL_VIDEO, seeded } from './shared'

function post(name: string, text: string): Step {
	return { name: `POST odd JSON: ${name}`, method: 'POST', path: '/api/playlists', text }
}

function patch(name: string, text: string): Step {
	return { name: `PATCH odd JSON: ${name}`, method: 'PATCH', path: `/api/playlists/${MINE}`, text }
}

function move(name: string, text: string): Step {
	return {
		name: `PATCH move odd JSON: ${name}`,
		method: 'PATCH',
		path: `/api/playlists/WL/videos/${WL_VIDEO}`,
		text,
	}
}

function watch(name: string, text: string): Step {
	return {
		name: `PATCH watch odd JSON: ${name}`,
		method: 'PATCH',
		path: `/api/watch/${seeded(12)}`,
		text,
	}
}

export const oddJson: Step[] = [
	post('a lone surrogate in the title', raw({}, { title: lone('Lone') })),
	post('only lone surrogates', raw({}, { title: `"${LOW}${HIGH}"` })),
	post(
		'a lone surrogate in the description',
		raw({ title: 'Lone text' }, { description: lone('d', LOW) }),
	),
	post('a lone surrogate privacy', raw({ title: 'Lone privacy' }, { privacy: lone('p') })),
	post('a lone surrogate key', raw({ title: 'Lone key' }, { [`a${HIGH}`]: '1' })),
	{ name: 'GET the playlists after lone surrogates', path: '/api/playlists' },
	post('an infinite title', raw({}, { title: '1e400' })),
	post('an infinite description', raw({ title: 'Infinite d' }, { description: '-1e400' })),
	post('an infinity elsewhere', raw({ title: 'Infinite elsewhere' }, { n: '1e400' })),
	post('deep nesting elsewhere', raw({ title: 'Deep elsewhere' }, { deep: nested(300) })),
	post('a deeply nested title', raw({}, { title: nested(300) })),
	post('a deeply nested root', nested(1000)),
	post('a deeply nested object', `${'{"a":'.repeat(500)}1${'}'.repeat(500)}`),
	patch('a lone surrogate title', raw({}, { title: lone('Renamed') })),
	patch('a lone surrogate description', raw({}, { description: lone('About', LOW) })),
	patch(
		'an infinity and deep nesting elsewhere',
		raw({ description: 'Calm' }, { n: '-1e400', deep: nested(400) }),
	),
	{ name: `GET ${MINE} after odd JSON`, path: `/api/playlists/${MINE}` },
	move('a lone surrogate id', raw({}, { after: lone('x') })),
	move('an infinite id', raw({}, { after: '1e400' })),
	move('an infinity elsewhere', raw({ after: null }, { n: '1e400' })),
	move('deep nesting elsewhere', raw({ after: null }, { deep: nested(100) })),
	watch('an infinity elsewhere', raw({ progress: 12 }, { n: '1e400' })),
	watch('deep nesting elsewhere', raw({ progress: 13 }, { deep: nested(300) })),
	watch('an infinite rating', raw({}, { rating: '1e400' })),
	watch('a lone surrogate rating', raw({}, { rating: lone('r') })),
	watch('a lone surrogate key', raw({ progress: 14 }, { [`k${LOW}`]: 'true' })),
	{ name: 'GET history after odd JSON', path: `/api/playlists/HL` },
]
