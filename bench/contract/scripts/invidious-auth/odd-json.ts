/*
 * `api:invidious-auth` playlist bodies `JSON.parse` takes and a strict JSON reader refuses
 * (../odd-json.ts): lone surrogates in what the routes store or echo, numbers past `f64` and
 * nesting deeper than 128 levels.
 */
import type { Step } from '../../lib/script'
import { LOW, lone, nested, raw } from '../odd-json'
import { MINE, iv, seeded } from './shared'

function create(name: string, text: string): Step {
	return iv({
		name: `iv: create odd JSON, ${name}`,
		method: 'POST',
		path: '/api/v1/auth/playlists',
		text,
	})
}

function patch(name: string, text: string): Step {
	return iv({
		name: `iv: patch odd JSON, ${name}`,
		method: 'PATCH',
		path: `/api/v1/auth/playlists/${MINE}`,
		text,
	})
}

function add(name: string, text: string): Step {
	return iv({
		name: `iv: add odd JSON, ${name}`,
		method: 'POST',
		path: `/api/v1/auth/playlists/${MINE}/videos`,
		text,
	})
}

export const oddJson: Step[] = [
	create('a lone surrogate title', raw({ privacy: 'private' }, { title: lone('Iv') })),
	create('a lone surrogate privacy', raw({ title: 'Iv privacy' }, { privacy: lone('p') })),
	create('an infinite title', raw({}, { title: '1e400' })),
	create('an infinity elsewhere', raw({ title: 'Iv infinite', privacy: 'public' }, { n: '1e400' })),
	create('deep nesting elsewhere', raw({ title: 'Iv deep' }, { deep: nested(300) })),
	create('a deeply nested root', nested(1500)),
	patch('a lone surrogate description', raw({}, { description: lone('About', LOW) })),
	patch('a lone surrogate title', raw({}, { title: lone('Mine') })),
	patch('an infinite description', raw({}, { description: '-1e400' })),
	patch(
		'deep nesting and an infinity elsewhere',
		raw({ privacy: 'unlisted' }, { deep: nested(3000), n: '1e400' }),
	),
	iv({ name: `iv: GET ${MINE} after odd JSON`, path: `/api/v1/auth/playlists/${MINE}` }),
	add('a lone surrogate id', raw({}, { videoId: lone('v') })),
	add('an infinite id', raw({}, { videoId: '1e400' })),
	add('an infinity elsewhere', raw({ videoId: seeded(370) }, { n: '1e400' })),
	add('deep nesting elsewhere', raw({ videoId: seeded(370) }, { deep: nested(300) })),
]
