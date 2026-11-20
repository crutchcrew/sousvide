#!/bin/sh
# Check a sousvide instance: GET /healthz and /readyz and report the status.
# Usage: check-instance.sh [base-url]   (default http://localhost:7676)
# Exit: 0 healthy, 1 unhealthy or not ready, 2 usage error or unreachable.
# Prints status lines only. It sends no credentials and never reads the data directory or .env.

set -u

base="${1:-http://localhost:7676}"
base="${base%/}"

case "$base" in
  http://* | https://*) ;;
  *)
    echo "usage: $0 [http(s)://host[:port]]" >&2
    exit 2
    ;;
esac

if ! command -v curl >/dev/null 2>&1; then
  echo "curl is required" >&2
  exit 2
fi

status=0

# Print "<path>: <http code> <first line of body>" and fail on a non-200 answer.
probe() {
  path="$1"
  body=$(curl --silent --show-error --max-time 10 --write-out '\n%{http_code}' "$base$path" 2>&1) || {
    echo "$path: unreachable ($(printf '%s' "$body" | tail -n 1))"
    return 2
  }
  code=$(printf '%s\n' "$body" | tail -n 1)
  first=$(printf '%s\n' "$body" | head -n 1)
  echo "$path: $code $first"
  [ "$code" = "200" ]
}

probe /healthz
case $? in
  0) ;;
  2) exit 2 ;;
  *) status=1 ;;
esac

# Without a metrics token /readyz returns only a status; 503 means degraded.
probe /readyz || status=1

if [ "$status" -eq 0 ]; then
  echo "sousvide at $base looks healthy"
else
  echo "sousvide at $base is unhealthy or not ready; check the logs (docker compose logs sousvide)" >&2
fi

exit "$status"
