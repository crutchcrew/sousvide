#!/bin/sh
# Checks the image without Cloudflare: the terms notice, the CONNECT front and the control endpoint,
# with a local SOCKS5 server (microsocks) standing in for WARP. Needs Docker and the network.
#
#   deploy/warp/smoke.sh [image]     builds the image from this directory when none is named
set -eu

image=${1:-}
if [ -z "$image" ]; then
    image=sousvide-warp:smoke
    docker build --tag "$image" "$(dirname "$0")"
fi

fail() {
    echo "FAIL: $*" >&2
    exit 1
}

pass() {
    echo "ok: $*"
}

if output=$(docker run --rm "$image" 2>&1); then
    fail 'the container started without WARP_ACCEPT_TOS'
fi
printf '%s\n' "$output" | grep -q 'WARP_ACCEPT_TOS=yes' || fail "no terms notice: $output"
pass 'refuses to start until the terms are accepted'

docker build --tag "$image-front" - << DOCKERFILE
FROM $image
RUN apt-get update && apt-get install -y --no-install-recommends microsocks
DOCKERFILE

# The two listeners as entrypoint.sh starts them, with microsocks on WARP's port. It leaves from this
# machine, which may have no IPv6.
container=$(docker run --detach --env WARP_EXIT=ipv4 --publish 127.0.0.1::1080 --publish 127.0.0.1::1081 \
    --entrypoint /bin/sh "$image-front" -c '
        microsocks -i 127.0.0.1 -p 40000 &
        socat TCP-LISTEN:1080,reuseaddr,fork "EXEC:/usr/local/lib/warp/serve.sh proxy,nofork" &
        socat TCP-LISTEN:1081,reuseaddr,fork "EXEC:/usr/local/lib/warp/serve.sh control,nofork" &
        wait')
trap 'docker rm --force "$container" > /dev/null' EXIT
proxy="http://$(docker port "$container" 1080/tcp)"
control="http://$(docker port "$container" 1081/tcp)"

# Prints the status of a request to the control endpoint, or 000 when there is no answer.
control_status() {
    curl --silent --output /dev/null --max-time 60 --write-out '%{http_code}' "$@" || true
}

# Prints the proxy's answer to CONNECT for a URL.
connect_status() {
    curl --silent --output /dev/null --max-time 20 --write-out '%{http_connect}' \
        --proxy "$proxy" "$1" || true
}

attempt=0
until [ "$(control_status "$control/")" = 404 ]; do
    attempt=$((attempt + 1))
    [ "$attempt" -lt 20 ] || fail 'the control endpoint did not come up'
    sleep 1
done
pass 'an unknown control path answers 404'

trace=$(curl --fail --silent --show-error --max-time 20 --proxy "$proxy" \
    https://www.cloudflare.com/cdn-cgi/trace) || fail 'no tunnel through the proxy'
printf '%s\n' "$trace" | grep -Eq '^ip=[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+$' ||
    fail "the tunnel did not leave over IPv4: $trace"
pass 'a tunnel to port 443 works and leaves over IPv4'

address=$(docker exec --env WARP_EXIT= "$container" \
    sh -c '. /usr/local/lib/warp/common.sh; bracket "$(resolve www.youtube.com)"')
case "$address" in
    '['*:*']') pass 'hosts resolve to IPv6 by default' ;;
    *) fail "www.youtube.com did not resolve to IPv6: $address" ;;
esac

[ "$(connect_status https://example.com:8443/)" = 405 ] || fail 'CONNECT to another port is not 405'
pass 'CONNECT to another port answers 405'

[ "$(connect_status https://no-such-host.invalid/)" = 502 ] || fail 'an unknown host is not 502'
pass 'a host that does not resolve answers 502'

status=$(curl --silent --output /dev/null --max-time 20 --write-out '%{http_code}' \
    --proxy "$proxy" http://example.com/ || true)
[ "$status" = 405 ] || fail "a plain GET through the proxy answered $status"
pass 'a request that is not CONNECT answers 405'

[ "$(control_status "$control/rotate")" = 404 ] || fail 'GET /rotate is not 404'
pass 'GET /rotate answers 404'

# No WARP daemon runs here, so the rotation itself fails.
[ "$(control_status --request POST "$control/rotate")" = 500 ] || fail 'a failed rotation is not 500'
pass 'a failed rotation answers 500'

docker exec --detach "$container" flock /run/warp-rotate.lock sleep 30
sleep 2
[ "$(control_status --request POST "$control/rotate")" = 409 ] ||
    fail 'a rotation during another one is not 409'
pass 'a rotation during another one answers 409'
