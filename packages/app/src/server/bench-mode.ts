import { env } from 'bun'

/**
 * `SOUSVIDE_BENCH=1`: the process runs under the benchmark harness in `bench/`. It turns on the
 * upstream override and `/api/bench/*`, and nothing else. Never set it on a real instance.
 */
export const benchMode = env.SOUSVIDE_BENCH === '1'
