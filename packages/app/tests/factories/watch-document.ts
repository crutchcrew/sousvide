import { Factory } from 'fishery'

import type { WatchDocument } from '#/features/player/api'

/* The envelope of `GET /api/watch/<id>`: a spec adds the parts its request names. */
export const watchDocumentFactory = Factory.define<WatchDocument>(() => ({
	id: 'abcdefghijk',
	pending: [],
	errors: {},
}))
