#!/bin/sh
# Gets a new WARP address and prints "<old> -> <new>" to stderr and the new address to stdout.
# Exits non-zero when WARP is not on afterwards or the address did not change.
set -eu

# shellcheck source=deploy/warp/common.sh
. /usr/local/lib/warp/common.sh

# One rotation at a time; the lock goes away with the process, even when it is killed.
exec 9>/run/warp-rotate.lock
flock -w 40 9

# The waits below add up to less than the 43 seconds the control endpoint allows: a rotation that
# is killed half-way can leave WARP off until the entrypoint's watchdog restarts the container.

# Without a working connection there is no old address, and any new one is an improvement.
old=$(wait_for_warp 1 2> /dev/null) || old=unknown

warp-cli --accept-tos disconnect > /dev/null
connect_warp > /dev/null
new=$(wait_for_warp 3) || new=''

# The same registration often gets the same address back: start over with a new one.
if [ -z "$new" ] || [ "$new" = "$old" ]; then
    warp-cli --accept-tos disconnect > /dev/null || true
    warp-cli --accept-tos registration delete > /dev/null
    register_warp > /dev/null
    connect_warp > /dev/null
    new=$(wait_for_warp 4) || new=''
fi

if [ -z "$new" ] || [ "$new" = "$old" ]; then
    echo "WARP address did not change: $old -> ${new:-none}" >&2
    exit 1
fi

echo "$old -> $new" >&2
echo "$new"
