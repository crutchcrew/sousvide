#!/bin/sh
# Shared by the entrypoint, rotate.sh and status.sh; source it, do not run it.

# WARP's proxy mode listens here, SOCKS5 on loopback only.
socks_port=40000

# The Cloudflare trace as seen through WARP: it lists `warp=on` and the exit address (`ip=`).
trace() {
    curl --fail --silent --max-time 3 \
        --proxy "socks5h://127.0.0.1:$socks_port" https://www.cloudflare.com/cdn-cgi/trace
}

# Succeeds when traffic through the proxy really leaves through WARP.
warp_on() {
    trace | grep -qx 'warp=on'
}

# Prints the exit address once WARP is on. An assigned address alone does not prove it is connected.
# Tries $1 times (10 by default); a try takes up to four seconds.
wait_for_warp() {
    attempts=${1:-10}
    attempt=0
    while [ "$attempt" -lt "$attempts" ]; do
        if result=$(trace) && printf '%s\n' "$result" | grep -qx 'warp=on'; then
            printf '%s\n' "$result" | sed -n 's/^ip=//p'
            return 0
        fi
        attempt=$((attempt + 1))
        sleep 1
    done
    echo 'WARP did not turn on' >&2
    return 1
}

# Proxy mode has to be set before connecting, and again after a new registration.
connect_warp() {
    warp-cli --accept-tos mode proxy
    warp-cli --accept-tos proxy port "$socks_port"
    warp-cli --accept-tos connect
}

register_warp() {
    warp-cli --accept-tos registration new
}
