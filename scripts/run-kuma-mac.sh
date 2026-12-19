#!/bin/sh
# Runs KUMA Karaoke from source on a Mac (development mode, rebuilds on change).
#   KUMA_NCN_ROOT=/path/to/NCN KUMA_SOUNDFONT=/path/to/font.sf2 scripts/run-kuma-mac.sh
# Without the two variables the app starts empty: set the paths in Settings.
# Needs Xcode Command Line Tools, Rust (rustup) and Node. See docs/MAC.md.
set -eu
cd "$(dirname "$0")/../apps/desktop"
if [ ! -d ui/node_modules ]; then
  npm ci --prefix ui
fi
exec ui/node_modules/.bin/tauri dev
