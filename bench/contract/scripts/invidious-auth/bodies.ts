/*
 * Playlist bodies with more than one invalid key: arktype reports the first in the schema's
 * declaration order (`bodySchema`: title, privacy; `patchSchema`: title, description, privacy),
 * whatever order the body sends them in.
 */
import type { Json, Step } from '../../lib/script'
import { MINE, write } from './shared'

function create(name: string, json: Json): Step {
	return write({
		name: `iv: create, ${name}`,
		method: 'POST',
		path: '/api/v1/auth/playlists',
		json,
	})
}

function patch(name: string, json: Json): Step {
	return write({
		name: `iv: patch, ${name}`,
		method: 'PATCH',
		path: `/api/v1/auth/playlists/${MINE}`,
		json,
	})
}

export const bodies: Step[] = [
	create('a numeric privacy before a boolean title', { privacy: 1, title: true }),
	create('a numeric title before a boolean privacy', { title: 1, privacy: true }),
	patch('a numeric privacy before a boolean title', { privacy: 1, title: true }),
	patch('a numeric description before a boolean title', { description: 1, title: true }),
	patch('a numeric privacy before a boolean description', { privacy: 1, description: true }),
	patch('every key invalid, last first', { privacy: true, description: 1, title: null }),
]
