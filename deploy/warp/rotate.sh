#!/bin/sh
# Gets a new WARP address and prints "<old> -> <new>" to stderr and the new address to stdout.
# Exits 75 when another rotation is running, and with another non-zero status when WARP is not on
# afterwards or the address did not change.
set -eu

# shellcheck source=deploy/warp/common.sh
. /usr/local/lib/warp/common.sh

# One rotation at a time. A second caller leaves at once: by the time the first one finished, the
# control endpoint would stop the second half-way. The lock goes away with the process.
exec 9> /run/warp-rotate.lock
if ! flock -n 9; then
    echo 'a rotation is already running' >&2
    exit 75
fi

# A rotation that stops half-way, on a failed step or when the control endpoint ends it, would leave
# WARP unregistered or disconnected. Put back what a start sets up; the entrypoint's watchdog restarts
# the container if even that fails.
# Runs from the EXIT trap, which shellcheck does not follow.
# shellcheck disable=SC2329
restore() {
    status=$?
    trap - EXIT
    if [ "$status" -ne 0 ]; then
        { ensure_registered && connect_warp; } > /dev/null 2>&1 || true
    fi
    exit "$status"
}
trap restore EXIT
trap 'exit 143' INT TERM

# The waits below add up to less than the time the control endpoint allows (serve.sh).

# Without a working connection there is no old address, and any new one is an improvement.
old=$(wait_for_warp 1 2> /dev/null) || old=unknown

# Already disconnected is as good as disconnected.
warp-cli --accept-tos disconnect > /dev/null || true
connect_warp > /dev/null
new=$(wait_for_warp 3) || new=''

# The same registration often gets the same address back: start over with a new one.
if [ -z "$new" ] || [ "$(network "$new")" = "$(network "$old")" ]; then
    warp-cli --accept-tos disconnect > /dev/null || true
    warp-cli --accept-tos registration delete > /dev/null
    register_warp > /dev/null
    connect_warp > /dev/null
    new=$(wait_for_warp 4) || new=''
fi

if [ -z "$new" ] || [ "$(network "$new")" = "$(network "$old")" ]; then
    echo "WARP address did not change: $old -> ${new:-none}" >&2
    exit 1
fi

echo "$old -> $new" >&2
echo "$new"
