// Startup only: loading these modules registers their canary probes. Import this before the canary runs.
import '#/features/channel/canary'
import '#/features/player/server/canary'
import '#/features/search/canary'
import '#/server/canary-probes'
