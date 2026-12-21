#!/bin/sh
# Starts the song-queue backend on Railway. The database lives in $DATA_DIR,
# which must be a mounted volume or the queue vanishes on every deploy.
set -eu

: "${APP_KEY:?Set APP_KEY}"

mkdir -p "$DATA_DIR"
touch "$DB_DATABASE"

php artisan migrate --force
php artisan optimize

# One-off: CLOSE_SESSIONS="CODE1 CODE2" closes those rooms at start.
if [ -n "${CLOSE_SESSIONS:-}" ]; then
  # shellcheck disable=SC2086
  php artisan sessions:close $CLOSE_SESSIONS || true
fi

# Fill the YouTube clip directory once, in the background, so the server
# starts at once. YOUTUBE_IMPORT_CHANNELS="gmmkaraoke other" (handles).
if [ -n "${YOUTUBE_IMPORT_CHANNELS:-}" ]; then
  # shellcheck disable=SC2086
  php artisan youtube:import-channel --if-empty $YOUTUBE_IMPORT_CHANNELS &
fi

export SERVER_NAME=":${PORT:-8080}"
exec frankenphp run --config /etc/frankenphp/Caddyfile
