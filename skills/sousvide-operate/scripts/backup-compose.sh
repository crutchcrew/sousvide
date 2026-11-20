#!/bin/sh
# Offline backup of a sousvide Docker Compose instance's /data volume.
# Usage: backup-compose.sh <destination-parent-dir> [service]   (run in the Compose directory)
#
# It STOPS the service (a few seconds of downtime), copies the whole /data directory (database with
# its WAL and SHM files, backups, and the auth-secret signing key) into a new private timestamped
# directory, then starts the service again. Ask the user before running it on a live instance.
# The copy contains the signing key: keep it private and off shared storage. Nothing is printed
# from the copied files.

set -eu

dest_parent="${1:-}"
service="${2:-sousvide}"

if [ -z "$dest_parent" ]; then
  echo "usage: $0 <destination-parent-dir> [service]" >&2
  exit 2
fi

container=$(docker compose ps --all --quiet "$service")
if [ -z "$container" ]; then
  echo "no container found for service '$service' in this directory" >&2
  exit 2
fi

umask 077
backup_dir="$dest_parent/sousvide-backup-$(date -u +%Y%m%dT%H%M%SZ)"
mkdir -p "$backup_dir"

# Start the service again however this script ends.
trap 'docker compose start "$service" >/dev/null' EXIT

docker compose stop "$service"
docker cp "$container:/data" "$backup_dir/data"

echo "backup written to $backup_dir (contains the signing key; keep it private)"
echo "also keep a copy of your compose.yaml, .env and any TLS files"
