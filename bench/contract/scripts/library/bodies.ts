/*
 * `api:library` bodies with more than one invalid key: arktype reports the first key in the
 * schema's declaration order (title, description, privacy, source; rating, played, progress,
 * watched), whatever order the body sends them in.
 */
import type { Json, Step } from '../../lib/script'
import { MINE, WATCH } from './shared'

function post(name: string, json: Json): Step {
	return { name: `POST ${name}`, method: 'POST', path: '/api/playlists', json }
}

function patch(name: string, json: Json): Step {
	return { name: `PATCH ${name}`, method: 'PATCH', path: `/api/playlists/${MINE}`, json }
}

function watch(name: string, json: Json): Step {
	return { name: `PATCH watch ${name}`, method: 'PATCH', path: `/api/watch/${WATCH}`, json }
}

export const bodies: Step[] = [
	post('a bad privacy before a boolean title', { privacy: 'x', title: true }),
	post('a numeric source before a boolean title', { source: 1, title: true }),
	post('a numeric description before a boolean title', { description: 1, title: true }),
	post('a numeric source before a bad privacy', { source: 1, privacy: 'x' }),
	post('a bad privacy before a boolean description', { privacy: 'x', description: true }),
	post('every key invalid, last first', { source: 1, privacy: 2, description: 3, title: false }),
	patch('a bad privacy before a boolean title', { privacy: 'x', title: true }),
	patch('a numeric description before a boolean title', { description: 1, title: true }),
	patch('a bad privacy before a boolean description', { privacy: 'x', description: true }),
	watch('watched, progress and played invalid, last first', {
		watched: 0,
		progress: 'x',
		played: 1,
	}),
	watch('watched and progress invalid, last first', { watched: 0, progress: 'x' }),
	watch('watched and rating invalid, last first', { watched: 0, rating: 5 }),
	watch('progress and rating invalid, last first', { progress: -1, rating: 2 }),
]
