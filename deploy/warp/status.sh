#!/bin/sh
# Exit 0 when WARP is on; used by the control endpoint's /healthz.
set -eu

# shellcheck source=deploy/warp/common.sh
. /usr/local/lib/warp/common.sh

warp_on
