#!/bin/zsh
# Fast render loop on the current ~/ci/kaneo checkout (already built): fresh DB, API + preview, render.mjs.
# usage: render-only.sh <outdir>
set -u
export PATH=/opt/homebrew/opt/postgresql@16/bin:/opt/homebrew/bin:$HOME/.bun/bin:/usr/local/bin:$PATH TZ=UTC
OUT=$1; mkdir -p $OUT; cd ~/ci/kaneo
# REBUILD=1: rebuild the web bundle first (after scp'ing edited sources over the checkout)
[[ -n ${REBUILD:-} ]] && (cd apps/web && VITE_API_URL=/api VITE_CLIENT_URL=http://localhost:5173 bun run vite build > $OUT/web-build.log 2>&1 || { echo "web build failed"; exit 1; })
PGDATA=~/ci/pgdata; PGPORT=55432
pkill -f kaneo-ci-api; pkill -f "vite preview"; sleep 1
pg_ctl -D $PGDATA status >/dev/null 2>&1 || pg_ctl -D $PGDATA -o "-p $PGPORT -k /tmp" -l ~/ci/pg.log -w start >/dev/null
psql -q -h /tmp -p $PGPORT -U postgres -c "DROP DATABASE IF EXISTS kaneo WITH (FORCE)" \
  -c "DO \$\$BEGIN CREATE ROLE kaneo LOGIN SUPERUSER; EXCEPTION WHEN duplicate_object THEN NULL; END\$\$" -c "CREATE DATABASE kaneo OWNER kaneo"
(cd apps/api && exec -a kaneo-ci-api env DATABASE_URL=postgresql://kaneo@localhost:$PGPORT/kaneo AUTH_SECRET=render-secret-with-at-least-32-characters \
  KANEO_API_URL=http://localhost:5173/api KANEO_CLIENT_URL=http://localhost:5173 bun dist/index.js > $OUT/api.log 2>&1 &)
(cd apps/web && bun run vite preview --port 5173 --strictPort > $OUT/preview.log 2>&1 &)
BASE=http://localhost:5173 OUT=$OUT node tests/ui-render/render.mjs; rc=$?
pkill -f kaneo-ci-api; pkill -f "vite preview"
exit $rc
