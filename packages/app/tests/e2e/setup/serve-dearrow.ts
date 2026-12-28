import { env, serve } from 'bun'

import { dearrowVideo } from './dearrow'

/* A DeArrow server that knows one video, whatever prefix it is asked for. */
export const server = serve({
	hostname: '127.0.0.1',
	port: Number(env.E2E_DEARROW_PORT),
	routes: {
		'/health': new Response('ok'),
		'/api/branding/:prefix': () =>
			Response.json({
				[dearrowVideo.id]: {
					titles: [{ title: dearrowVideo.title, original: false, votes: 1, locked: false }],
					thumbnails: [],
				},
			}),
	},
	fetch: () => new Response(null, { status: 404 }),
})
