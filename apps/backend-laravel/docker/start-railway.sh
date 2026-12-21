#!/bin/sh
# Starts the song-queue backend on Railway. The database lives in $DATA_DIR,
# which must be a mounted volume or the queue vanishes on every deploy.
set -eu

: "${APP_KEY:?Set APP_KEY}"

mkdir -p "$DATA_DIR"
touch "$DB_DATABASE"

php artisan migrate --force
php artisan optimize

export SERVER_NAME=":${PORT:-8080}"
exec frankenphp run --config /etc/frankenphp/Caddyfile
