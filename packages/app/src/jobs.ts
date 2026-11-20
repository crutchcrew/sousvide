// Startup only: side-effect imports of the feature job modules, each of which registers its jobs
// with the runner at load time. `middleware.ts` imports this before `./server/jobs`, which starts
// the runner once everything is registered. Nothing else belongs here, and nothing imports it
// besides the middleware.

import './features/channel/jobs/refresh-channels'
import './features/comments/server/jobs'
import './features/library/server/backfill-videos'
import './features/library/server/prune-cache'
import './features/feed/server/jobs'
import './server/aislist-job'
