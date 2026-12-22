#!/bin/sh
# Shared by the entrypoint, rotate.sh and status.sh; source it, do not run it.

# WARP's proxy mode listens here, SOCKS5 on loopback only.
socks_port=40000

# Prints the address of a host that WARP is to connect to. WARP has an IPv4 and an IPv6 exit and picks
# the one of the address it is given, so this decides which address YouTube sees. Every tunnel has to
# take the same one: media URLs are bound to the address that asked for them.
# IPv6 by default: many people share each IPv4 exit, and YouTube shows its bot check to those far more
# often (measured 2026-12-22: 0 of 10 IPv6 exits refused, 5 of 10 IPv4 ones at the same moments).
# `getent hosts` asks for IPv6 first, also where the container has no IPv6 of its own, and prints IPv4
# when there is none. WARP_EXIT=ipv4 takes the IPv4 exit.
resolve() {
    if [ "${WARP_EXIT:-ipv6}" = ipv4 ]; then
        getent ahostsv4 "$1"
    else
        getent hosts "$1"
    fi | awk 'NR == 1 { print $1 }'
}

# An address as socat and curl write it: IPv6 in brackets.
bracket() {
    case "$1" in
        *:*) echo "[$1]" ;;
        *) echo "$1" ;;
    esac
}

# The Cloudflare trace as seen through WARP: it lists `warp=on` and the exit address (`ip=`).
# It goes to an address from resolve, as every tunnel of serve.sh does, so the address printed is the
# one sousvide's requests leave from.
trace() {
    trace_address=$(resolve www.cloudflare.com)
    [ -n "$trace_address" ] || return 1
    curl --fail --silent --max-time 3 --resolve "www.cloudflare.com:443:$(bracket "$trace_address")" \
        --proxy "socks5://127.0.0.1:$socks_port" https://www.cloudflare.com/cdn-cgi/trace
}

# The part of an exit address that tells two exits apart. For IPv6 the network: a block may well cover
# all of it, so another address in the same one does not count as new. For IPv4 the whole address.
network() {
    echo "${1%%::*}"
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

# Proxy mode has to be set before connecting, and again after a new registration. It only works
# over MASQUE, which needs outbound UDP. A client that has no such setting already uses MASQUE.
connect_warp() {
    warp-cli --accept-tos mode proxy
    warp-cli --accept-tos proxy port "$socks_port"
    warp-cli --accept-tos tunnel protocol set MASQUE ||
        echo 'could not set the tunnel protocol to MASQUE' >&2
    warp-cli --accept-tos connect
}

register_warp() {
    warp-cli --accept-tos registration new
}

# Registers unless a registration is already there: the one in the volume, or the one a rotation made.
ensure_registered() {
    if ! registration=$(warp-cli --accept-tos registration show 2>&1) ||
        printf '%s\n' "$registration" | grep -qi missing; then
        register_warp
    fi
}
