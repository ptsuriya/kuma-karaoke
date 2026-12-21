# Railway image for the song-queue backend (guest SPA + Laravel API).
# Build context is the repo root, because the guest SPA (apps/user-panel)
# builds into this app's public/guest. See railway.json at the repo root.
# The database is SQLite on the /data volume; mhee-dev runs without Docker.

FROM node:24-trixie-slim AS guest
WORKDIR /repo
RUN npm install -g pnpm@10.33.2
COPY . .
RUN pnpm install --frozen-lockfile --filter user-panel \
    && pnpm --filter user-panel build

FROM dunglas/frankenphp:1-php8.4 AS base
WORKDIR /app

FROM base AS vendor
RUN apt-get update && apt-get install -y --no-install-recommends git unzip && rm -rf /var/lib/apt/lists/*
COPY --from=composer:2 /usr/bin/composer /usr/local/bin/composer
COPY apps/backend-laravel/composer.json apps/backend-laravel/composer.lock ./
RUN composer install --no-dev --no-scripts --no-autoloader --no-interaction
COPY apps/backend-laravel/ ./
RUN composer dump-autoload --optimize --no-dev

FROM base
RUN mv "$PHP_INI_DIR/php.ini-production" "$PHP_INI_DIR/php.ini"
COPY --from=vendor /app /app
COPY --from=guest /repo/apps/backend-laravel/public/guest /app/public/guest
RUN rm -f bootstrap/cache/*.php && chown -R www-data:www-data storage bootstrap/cache
ENV APP_ENV=production APP_DEBUG=false LOG_CHANNEL=stderr LOG_LEVEL=warning \
    APP_NAME="KUMA Karaoke" DATA_DIR=/data \
    DB_CONNECTION=sqlite DB_DATABASE=/data/kuma.sqlite
CMD ["sh", "docker/start-railway.sh"]
