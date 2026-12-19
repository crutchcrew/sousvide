#!/bin/bash
# Answers one HTTP request on stdin and stdout. socat runs it for each connection (entrypoint.sh):
#
#   serve.sh proxy     port 1080: `CONNECT <host>:443`, tunnelled through WARP's SOCKS5 port
#   serve.sh control   port 1081: `POST /rotate` runs rotate.sh and answers with the new address
#
# Neither port is published by compose.yaml: only services on the Compose network reach them.
set -u
# Byte counts for Content-Length.
export LC_ALL=C

# shellcheck source=deploy/warp/common.sh
. /usr/local/lib/warp/common.sh

# sousvide only tunnels HTTPS, and a proxy that reaches any port is a bigger door than it needs.
tunnel_port=443
# sousvide gives up on a rotation after 45 seconds. rotate.sh is told to stop at 39 and has four more
# to put WARP back before it is killed.
rotate_timeout=39
rotate_grace=4

reply() {
    body=${2:-}
    printf 'HTTP/1.1 %s\r\nContent-Type: text/plain; charset=utf-8\r\nContent-Length: %s\r\nConnection: close\r\n\r\n%s' \
        "$1" "${#body}" "$body"
    exit 0
}

# The request line into $method and $target; the headers are read and dropped. Bash reads a socket
# one byte at a time, so nothing behind the blank line is consumed.
read_request() {
    IFS=' ' read -r -t 10 -n 8192 method target _ || reply '400 Bad Request'
    headers=0
    while :; do
        IFS= read -r -t 10 -n 8192 line || reply '400 Bad Request'
        [ -n "${line%$'\r'}" ] || return 0
        headers=$((headers + 1))
        [ "$headers" -le 100 ] || reply '400 Bad Request'
    done
}

proxy() {
    read_request
    [ "$method" = CONNECT ] && [ "${target##*:}" = "$tunnel_port" ] ||
        reply '405 Method Not Allowed' "Only CONNECT to port $tunnel_port"$'\n'

    host=${target%:*}
    [[ $host =~ ^[A-Za-z0-9.-]{1,253}$ ]] || reply '400 Bad Request'

    # Media URLs are bound to the address that asked for them, and WARP has an IPv4 and an IPv6 exit.
    # Handing WARP an IPv4 destination keeps every tunnel on the IPv4 exit, as sousvide pins IPv4
    # when it connects directly.
    address=$(getent ahostsv4 "$host" | awk 'NR == 1 { print $1 }')
    [ -n "$address" ] || reply '502 Bad Gateway'

    # The SOCKS connection opens after this reply, so a refusal from WARP closes the tunnel instead of
    # answering 502. To sousvide both are a failed request.
    printf 'HTTP/1.1 200 Connection Established\r\n\r\n'
    exec socat STDIO "SOCKS5-CONNECT:127.0.0.1:$socks_port:$address:$tunnel_port"
}

control() {
    read_request
    [ "$method $target" = 'POST /rotate' ] || reply '404 Not Found' $'not found\n'

    # timeout signals the whole process group, warp-cli included. rotate.sh logs to stderr.
    output=$(timeout -s TERM -k "$rotate_grace" "$rotate_timeout" /usr/local/lib/warp/rotate.sh)
    case $? in
        0) reply '200 OK' "$output"$'\n' ;;
        75) reply '409 Conflict' $'a rotation is already running\n' ;;
        *) reply '500 Internal Server Error' $'rotation failed\n' ;;
    esac
}

case "${1:-}" in
    proxy) proxy ;;
    control) control ;;
    *)
        echo "usage: $0 proxy|control" >&2
        exit 2
        ;;
esac
