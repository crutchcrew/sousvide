#!/bin/sh
# Builds the page and, the first time, its media (macOS only: AVFoundation).
set -e
cd "$(dirname "$0")"
[ -f media/timing.json ] || swift make-media.swift media
cd ../.. && bun --bun astro build --root spikes/player-persistence
