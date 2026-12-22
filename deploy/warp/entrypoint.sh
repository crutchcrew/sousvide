#!/bin/sh
# Starts WARP in proxy mode and the HTTP front for it (socat with serve.sh), and stays up while all run.
set -eu

if [ "${WARP_ACCEPT_TOS:-}" != yes ]; then
    cat >&2 << 'MESSAGE'
Cloudflare's terms apply to WARP: https://www.cloudflare.com/application/terms/
This image does not accept them for you. Read them, and set WARP_ACCEPT_TOS=yes to accept.
MESSAGE
    exit 1
fi

# shellcheck source=deploy/warp/common.sh
. /usr/local/lib/warp/common.sh

service_pid=''
proxy_pid=''
control_pid=''

# Runs from the EXIT trap, which shellcheck does not follow.
# shellcheck disable=SC2329
stop() {
    trap - EXIT
    for pid in $control_pid $proxy_pid $service_pid; do
        kill "$pid" 2> /dev/null || true
    done
    wait || true
}
trap stop EXIT
trap 'exit 0' INT TERM

# Its debug log would fill the container's, about 45 MB a day. The daemon keeps the same log in the
# volume: /var/lib/cloudflare-warp/cfwarp_service_log.txt.
warp-svc > /dev/null &
service_pid=$!

attempt=0
until warp-cli --accept-tos status > /dev/null 2>&1; do
    kill -0 "$service_pid" 2> /dev/null || { echo 'warp-svc exited' >&2; exit 1; }
    attempt=$((attempt + 1))
    if [ "$attempt" -ge 30 ]; then
        echo 'warp-svc did not start' >&2
        exit 1
    fi
    sleep 1
done

# Cloudflare's repository offers only its newest client, so the build decides the version: name it
# in the log, where a change in behaviour can be matched to it.
warp-cli --version || true

# The registration lives in the volume, so a restart keeps its identity.
ensure_registered
connect_warp
wait_for_warp

# One serve.sh per connection, on the connection itself (nofork): socat only accepts.
# -d0 logs errors only: socat 1.8 otherwise warns about a child that has not exited yet, again and again.
socat -d0 TCP-LISTEN:1080,reuseaddr,fork,max-children=256 'EXEC:/usr/local/lib/warp/serve.sh proxy,nofork' &
proxy_pid=$!
socat -d0 TCP-LISTEN:1081,reuseaddr,fork,max-children=4 'EXEC:/usr/local/lib/warp/serve.sh control,nofork' &
control_pid=$!

# Leave when any of them dies, or when WARP has been off for two minutes (a rotation that was cut
# short can leave it disconnected or unregistered), so the container's restart policy starts over.
ticks=0
failures=0
while kill -0 "$service_pid" 2> /dev/null && kill -0 "$proxy_pid" 2> /dev/null &&
    kill -0 "$control_pid" 2> /dev/null; do
    sleep 2 &
    wait $! || true
    ticks=$((ticks + 1))
    if [ "$ticks" -ge 15 ]; then
        ticks=0
        if warp_on; then
            failures=0
        else
            failures=$((failures + 1))
        fi
        if [ "$failures" -ge 4 ]; then
            echo 'WARP stayed off for two minutes' >&2
            exit 1
        fi
    fi
done
echo 'warp-svc or a listener exited' >&2
exit 1
