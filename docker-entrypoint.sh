#!/bin/sh
set -eu

if [ -n "${DATABASE_URL:-}" ]; then
  echo "Applying database migrations..."
  node /app/scripts/migrate.mjs
fi

echo "Starting Next.js standalone server..."
exec node /app/server.js
