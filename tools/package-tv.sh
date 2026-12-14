#!/bin/sh
# Build the LG TV package (app + helper service) without the unit tests.
# Usage: sh tools/package-tv.sh [output-folder]   (default ~/Desktop/KayanIPTV; needs the webOS CLI on PATH)
set -e
cd "$(dirname "$0")/.."
OUT="${1:-$HOME/Desktop/KayanIPTV}"
mkdir -p "$OUT"
ares-package lg-iptv lg-iptv/service -e "*.test.js" -o "$OUT"
