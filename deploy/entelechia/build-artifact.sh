#!/bin/bash
# fxbuilder: build an independently verified main, emit only the build receipt on stdout.
set -euo pipefail
umask 077
sha=$1
[[ $sha =~ ^[0-9a-f]{40}$ ]]
root=/srv/fxbuilder-storage/scratch
cache=/mnt/deepvault/cache
[[ $(findmnt -n -T "$cache" -t nfs4 -o SOURCE) == 192.168.3.1:/mnt/DeepVault/fxcompute ]]
[[ $(findmnt -n -T "$root" -o TARGET) == /srv/fxbuilder-storage ]]
exec 9>"$HOME/.cache/kaneo-hx/lock"
flock -n 9 || exit 75
[[ $(awk '/MemAvailable:/ {print $2}' /proc/meminfo) -ge 4194304 && $(df -Pk "$root" | awk 'NR==2 {print $4}') -gt 6291456 ]] || exit 75
cd "$root"
mkdir -p kaneo-builder "$cache/kaneo-turbo"
cd kaneo-builder
export PATH="$PWD/bin:$HOME/.local/bin:/usr/bin:/bin" CI=1 HUSKY=0 BUN_INSTALL_CACHE_DIR="$PWD/bun-cache"
run=$(mktemp -d "$PWD/build.XXXXXXXX")
trap 'rm -rf "$run"' EXIT
cd "$run"
# Fetch public main independently so an archive header alone cannot assert provenance.
git init -q --bare source.git
git -C source.git fetch -q --no-tags --depth=1 https://github.com/IEatCodeDaily/kaneo.git refs/heads/main
[[ $(git -C source.git rev-parse FETCH_HEAD) == "$sha" ]]
git -C source.git archive "$sha" > source.tar
[[ $(git get-tar-commit-id < source.tar) == "$sha" ]]
mkdir app; cd app
tar -xf ../source.tar
[[ $(node -p 'require("./package.json").packageManager') == "bun@$(bun --version)" ]]
# Public browser origins only. Never send the API or runtime environment to the builder.
printf 'VITE_API_URL=https://kaneo.entelechia.cloud/api\nVITE_CLIENT_URL=https://kaneo.entelechia.cloud\nVITE_TURNSTILE_SITE_KEY=\n' > apps/web/.env.production.local
bun install --frozen-lockfile --ignore-scripts >&2
KANEO_VERSION="main-${sha:0:8}" bun run build --concurrency=1 --cache-dir="$cache/kaneo-turbo" --force 2>&1 | tee ../build.log >&2
grep -qE '([0-9]+) successful, \1 total' ../build.log
printf '%s\n' "$(uname -sm) $(getconf GNU_LIBC_VERSION) bun@$(bun --version)" > .platform
sha256sum ../source.tar | cut -d' ' -f1 > .source-sha256
[[ -s apps/api/dist/index.js && -s apps/web/dist/index.html ]]
grep -Fq "main-${sha:0:8}" apps/web/dist/assets/*.js
if grep -Fq KANEO_TURNSTILE_SITE_KEY apps/web/dist/assets/*.js; then exit 1; fi
printf '%s\n' "$sha" > .revision
# Vite preview and external API imports need the installed workspace links intact.
tar --exclude='.turbo' --exclude='.cache' --exclude='.env*' -cf - . | zstd -q -T1 -1 -o ../bundle.zst
mv ../bundle.zst ../../latest.zst
cd ../..
sha256sum latest.zst
