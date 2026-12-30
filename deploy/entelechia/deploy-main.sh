#!/bin/bash
# Talos internal copy only. The timer requests CI-green main from the relay,
# then verifies and consumes its artifact. Neither serving slot depends on NFS.
# Install as ~/.local/bin/kaneo-deploy-main alongside kaneo-stage and kaneo-receive.
# Runtime env lives in ~/.config/kaneo-entelechia/ (api.env, web.env, web.env.production.local).
set -Eeuo pipefail
NODE_BIN="$HOME/.local/share/fnm/node-versions/v22.23.1/installation/bin"
export PATH="$HOME/.bun/bin:$NODE_BIN:/usr/local/bin:/usr/bin:/bin"

REPO=IEatCodeDaily/kaneo
umask 077
VAULT=/mnt/deepvault/kaneo
[[ $(findmnt -n -T "$VAULT" -t nfs4 -o SOURCE) == 192.168.3.1:/mnt/DeepVault/talos ]]
GIT_DIR="$VAULT/main.git"
TREES=("$HOME/worktrees/kfl387" "$HOME/worktrees/kfl387b")
ENV_DIR="$HOME/.config/kaneo-entelechia"
STATE="$HOME/.local/state/kaneo-entelechia"
UNITS=(kaneo-dev-api kaneo-dev-web)
DROPIN=entelechia-worktree.conf
mkdir -p "$STATE"
exec 9>"$STATE/lock"
flock -n 9 || exit 0

# This script is the only owner of the units' WorkingDirectory and ExecStart: drop-ins
# from older deploy schemes (sorting after ours would silently win) are retired.
# A Bun tree (has the Bun lockfile) runs on Bun; a pre-Bun tree (a rollback target) keeps Node.
exec_for() { # unit tree
  case "$1:$([ -f "$2/bun.lock" ] && echo bun || echo node)" in
    kaneo-dev-api:bun) echo "$HOME/.bun/bin/bun apps/api/dist/index.js" ;;
    kaneo-dev-web:bun) echo "$HOME/.bun/bin/bun run --cwd apps/web preview" ;;
    kaneo-dev-api:node) echo "$NODE_BIN/node --enable-source-maps apps/api/dist/index.js" ;;
    kaneo-dev-web:node) echo "$NODE_BIN/corepack pnpm --filter @kaneo/web preview" ;;
  esac
}
point_units_at() {
  for u in "${UNITS[@]}"; do
    d="$HOME/.config/systemd/user/$u.service.d"
    for f in "$d"/*.conf; do
      [ "$(basename "$f")" = "$DROPIN" ] && continue
      if grep -Eq '^(WorkingDirectory|ExecStart)=' "$f"; then mv "$f" "$STATE/retired-$u-$(basename "$f")"; fi
    done
    printf '[Service]\nWorkingDirectory=%s\nExecStart=\nExecStart=%s\n' "$1" "$(exec_for "$u" "$1")" >"$d/$DROPIN"
  done
  systemctl --user daemon-reload
}
healthy() { # url
  for _ in $(seq 1 120); do
    curl -fsS --max-time 2 "$1" >/dev/null && return 0
    sleep 2
  done
  return 1
}
API=http://127.0.0.1:1337/api/health
WEB=http://127.0.0.1:5173/

git -C "$GIT_DIR" fetch -q --depth=1 --no-tags origin main
SHA=$(git -C "$GIT_DIR" rev-parse origin/main)
if [ "$SHA" = "$(cat "$STATE/deployed-sha" 2>/dev/null)" ]; then
  # Entelechia serves main only: if anything repointed the units since the
  # last deploy (a hand-run branch preview), put them back on main's tree.
  TREE=$(cat "$STATE/deployed-tree" 2>/dev/null || true)
  if [ -n "$TREE" ] && { [ "$(systemctl --user show kaneo-dev-api -p WorkingDirectory --value)" != "$TREE" ] \
    || [[ "$(systemctl --user show kaneo-dev-api -p ExecStart --value)" != *"$(exec_for kaneo-dev-api "$TREE")"* ]]; }; then
    echo "units drifted off $TREE; restoring main ${SHA:0:8}"
    point_units_at "$TREE"
    systemctl --user restart "${UNITS[@]}"
    if healthy "$API" && healthy "$WEB"; then echo "restored"; else echo "restore unhealthy"; fi
  fi
  exit 0
fi
# A commit that failed to deploy is not retried until main moves again.
[ "$SHA" = "$(cat "$STATE/failed-sha" 2>/dev/null)" ] && exit 0

ci=$(gh run list -R "$REPO" --workflow ci.yml --branch main --event push --commit "$SHA" --limit 1 \
  --json status,conclusion --jq '.[0] | select(.status == "completed") | .conclusion // ""')
case "$ci" in
  success) ;;
  "") echo "waiting for CI on ${SHA:0:8}"; exit 0 ;;
  # Not recorded as failed-sha: a CI re-run that turns green still deploys.
  *) echo "CI $ci on ${SHA:0:8}, not deploying"; exit 0 ;;
esac

# CI and the images test the pinned Bun, so the host must not run another one.
# Like a red CI this is not recorded as failed-sha: once the host is fixed, the next run deploys.
PINNED=$(git -C "$GIT_DIR" show "$SHA:package.json" | sed -n 's/.*"packageManager": "bun@\([^"]*\)".*/\1/p')
HOST_BUN=$("$HOME/.bun/bin/bun" --version || true)
if [ -z "$PINNED" ] || [ "$HOST_BUN" != "$PINNED" ]; then
  echo "host has Bun '$HOST_BUN', ${SHA:0:8} pins '$PINNED', not deploying"
  exit 1
fi

status() { # state description
  gh api -X POST "repos/$REPO/statuses/$SHA" -f state="$1" -f context=entelechia \
    -f target_url=https://kaneo.entelechia.cloud -f description="$2" >/dev/null || true
}
fail() {
  echo "FAILED: $1"
  echo "$SHA" >"$STATE/failed-sha"
  status failure "$1"
  exit 1
}
# Do not refresh the request timestamp on each tick. A lost relay must be visible.
request="$STATE/requested-sha"
ready="$STATE/$SHA.ready"
if [[ ! -f $ready ]]; then
  if [[ ! -f $request || $(cat "$request") != "$SHA" ]]; then
    printf '%s\n' "$SHA" > "$STATE/request.tmp"
    mv "$STATE/request.tmp" "$request"
    status pending "waiting for builder: ${SHA:0:8}"
  elif (( $(date +%s) - $(stat -c %Y "$request") > 3600 )); then
    mv "$request" "$STATE/$SHA.expired"
    fail "builder timeout: ${SHA:0:8}"
  fi
  echo "waiting for builder: $SHA"
  exit 0
fi
DIGEST=$(cat "$ready")
ARCHIVE="$VAULT/artifacts/$SHA-$DIGEST.tar.zst"
if [[ ! $DIGEST =~ ^[0-9a-f]{64}$ || ! -f $ARCHIVE || $(sha256sum "$ARCHIVE" | cut -d' ' -f1) != "$DIGEST" ]]; then
  mv "$ready" "$STATE/$SHA.invalid"
  if [[ -f $STATE/$SHA.retried ]]; then fail "repeated invalid artifact"; fi
  touch "$STATE/$SHA.retried"
  status error "invalid artifact, requesting one rebuild"
  exit 1
fi
BACKUP="$VAULT/backups/$SHA-$(date -u +%Y%m%dT%H%M%SZ).dump"
trap 'if (( BASH_SUBSHELL == 0 )); then fail "deploy script error at line $LINENO"; fi' ERR

LIVE=$(systemctl --user show kaneo-dev-api -p WorkingDirectory --value)
[[ $LIVE == "${TREES[0]}" || $LIVE == "${TREES[1]}" ]]
[[ $LIVE == "$(systemctl --user show kaneo-dev-web -p WorkingDirectory --value)" ]]
NEW=${TREES[0]}
[ "$LIVE" = "$NEW" ] && NEW=${TREES[1]}
echo "deploying ${SHA:0:8}: $LIVE -> $NEW"
status pending "deploying ${SHA:0:8}"

# Retire each legacy detached slot once. Never remove an unrelated checkout.
[[ $(realpath -m "$NEW") == "$NEW" && ! -L $NEW ]]
free=$(df -PB1 "$HOME/worktrees" | awk 'NR==2 {print $4}')
size=$(stat -c %s "$ARCHIVE")
(( free > size + 2147483648 )) || fail "insufficient slot space"
STAGE=$(mktemp -d "$HOME/worktrees/.kaneo.XXXXXXXX")
trap 'rm -rf -- "$STAGE"' EXIT
SOURCE_HASH=$(git -C "$GIT_DIR" archive "$SHA" | sha256sum | cut -d' ' -f1)
"$HOME/.local/bin/kaneo-stage" "$ARCHIVE" "$DIGEST" "$SHA" "$STAGE" "$PINNED" "$SOURCE_HASH" || fail "invalid build artifact"
# Fail closed if the public settings no longer match this self-hosted build.
install -m600 "$ENV_DIR/web.env" "$STAGE/apps/web/.env"
install -m600 "$ENV_DIR/web.env.production.local" "$STAGE/apps/web/.env.production.local"
(
  cd "$STAGE/apps/web"
  node --input-type=module <<'JS'
import { loadEnv } from 'vite';
const web = loadEnv('production', process.cwd(), 'VITE_');
const origin = 'https://kaneo.entelechia.cloud';
if (web.VITE_CLIENT_URL?.replace(/\/$/, "") !== origin || web.VITE_API_URL !== `${origin}/api` ||
    (web.VITE_APP_URL && web.VITE_APP_URL !== origin) || web.VITE_TURNSTILE_SITE_KEY) {
  throw Error('public browser settings differ from build');
}
JS
)
install -m600 "$ENV_DIR/api.env" "$STAGE/.env"
(
  cd "$STAGE" || exit 1
  node --input-type=module -e 'import { config } from "dotenv-mono"; config(); if (process.env.KANEO_CLOUD === "true") process.exit(1)'
) || fail "cannot verify self-hosted API configuration"
if [[ -f $NEW/.git ]]; then
  [[ $(git -C "$NEW" rev-parse --path-format=absolute --git-common-dir) == "$HOME/repos/kaneo/.git" ]]
  if git -C "$NEW" symbolic-ref -q HEAD || [[ -n $(git -C "$NEW" status --porcelain) ]]; then
    fail "refusing to replace modified worktree"
  fi
  git -C "$HOME/repos/kaneo" worktree remove "$NEW"
elif [[ -d $NEW ]]; then
  [[ -f $NEW/.revision && $(cat "$NEW/.revision") =~ ^[0-9a-f]{40}$ ]]
  rm -rf --one-file-system -- "$NEW"
fi
mv -T "$STAGE" "$NEW"
trap - EXIT

cd "$NEW"

# Backup before cutover: migrations run when the new API boots.
BACKUP="$BACKUP.partial" node --input-type=module <<'JS' || fail "database backup failed"
import { config } from 'dotenv-mono';
import pg from './apps/api/node_modules/pg/lib/index.js';
import { spawnSync } from 'node:child_process';
import { chmodSync } from 'node:fs';
config();
const path = process.env.BACKUP;
const url = new URL(process.env.DATABASE_URL);
const c = new pg.Client({ connectionString: process.env.DATABASE_URL }); await c.connect();
const major = Math.floor(Number((await c.query('SHOW server_version_num')).rows[0].server_version_num) / 10000);
await c.end();
const bin = `/usr/lib/postgresql/${major}/bin/`;
const env = { ...process.env, PGPASSWORD: decodeURIComponent(url.password), PGHOST: url.hostname,
  PGPORT: url.port || '5432', PGUSER: decodeURIComponent(url.username), PGDATABASE: url.pathname.slice(1) };
if (spawnSync(bin + 'pg_dump', ['--format=custom', '--no-owner', '--file', path], { env }).status !== 0) process.exit(1);
chmodSync(path, 0o600);
if (spawnSync(bin + 'pg_restore', ['--list', path], { stdio: 'ignore' }).status !== 0) process.exit(1);
if (spawnSync(bin + 'pg_restore', ['--file=/dev/null', path], { stdio: 'ignore' }).status !== 0) process.exit(1);
JS
mv "$BACKUP.partial" "$BACKUP"
echo "backup verified: $BACKUP"
[[ $(git -C "$GIT_DIR" ls-remote origin refs/heads/main | cut -f1) == "$SHA" ]] || fail "main moved"

rollback() {
  trap - ERR
  # Bash suppresses nested ERR traps. Record a failed rollback even on early exit.
  trap 'fail "rollback failed: check both services"' EXIT
  point_units_at "$LIVE"
  systemctl --user restart "${UNITS[@]}"
  trap - EXIT
  if healthy "$API" && healthy "$WEB"; then
    fail "cutover failed, restored $(basename "$LIVE")"
  fi
  fail "cutover and rollback both unhealthy"
}
trap 'if (( BASH_SUBSHELL == 0 )); then rollback; fi' ERR
point_units_at "$NEW"
systemctl --user restart kaneo-dev-api
healthy "$API"
systemctl --user restart kaneo-dev-web
for u in "${UNITS[@]}"; do
  [[ $(systemctl --user show "$u" -p WorkingDirectory --value) == "$NEW" ]]
done
healthy "$WEB"
served=$(curl -fsS --max-time 10 "$WEB" | grep -o 'index-[A-Za-z0-9_-]*\.js' | head -1)
[[ -s $NEW/apps/web/dist/assets/$served ]]
curl -fsS --max-time 15 "${WEB}assets/$served" | cmp - "$NEW/apps/web/dist/assets/$served"

trap - ERR
echo "$SHA" >"$STATE/deployed-sha"
echo "$NEW" >"$STATE/deployed-tree"
rm -f "$STATE/failed-sha" "$STATE/$SHA.retried"
status success "deployed ${SHA:0:8} ($served)"
echo "deployed ${SHA:0:8} from $NEW ($served)"
