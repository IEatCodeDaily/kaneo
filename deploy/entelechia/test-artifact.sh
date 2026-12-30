#!/bin/bash
# Exercise the same gate as the timer, without touching units or the database.
set -euo pipefail
cd "$(dirname "$0")"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
sha=61c00405703cf813689c44e178b8ea6b07738dc7
mkdir -p "$tmp/app/apps/api/dist" "$tmp/app/apps/web/dist"
cd "$tmp/app"
printf '%s\n' "$sha" > .revision
printf 'api' > apps/api/dist/index.js
printf 'web' > apps/web/dist/index.html
mkdir apps/web/dist/assets
printf 'const key="";' > apps/web/dist/assets/sign-in.js
printf 'const key="";' > apps/web/dist/assets/sign-up.js
source_hash=$(printf 'source' | sha256sum | cut -d' ' -f1)
printf '%s\n' "$source_hash" > .source-sha256
printf '%s\n' "$(uname -sm) $(getconf GNU_LIBC_VERSION) bun@1.5.0" > .platform
printf '1' > bun.lock
printf '1' > apps/web/vite.config.ts
mkdir -p apps/api/drizzle/meta
printf '{}' > apps/api/drizzle/meta/_journal.json
tar --zstd -cf ../artifact .
cd - >/dev/null
digest=$(sha256sum "$tmp/artifact" | cut -d' ' -f1)
stage() {
  out=$(mktemp -d "$tmp/candidate.XXXXXXXX")
  bash stage-artifact.sh "$tmp/artifact" "$digest" "$1" "$out" "${2:-1.5.0}" "${3:-$source_hash}"
}
stage "$sha"
cmp "$tmp/app/apps/api/dist/index.js" "$out/apps/api/dist/index.js"
if stage "$sha" 1.4.0; then echo 'accepted a mismatched Bun version'; exit 1; fi
if stage "$sha" 1.5.0 "$(printf wrong | sha256sum | cut -d' ' -f1)"; then echo 'accepted wrong source'; exit 1; fi
if stage "${sha%?}0"; then exit 1; fi
[[ -s $out/.revision ]]
printf 'corrupt' >> "$tmp/artifact"
if stage "$sha"; then exit 1; fi
[[ -z $(ls -A "$out") ]]
for placeholder in KANEO_TURNSTILE_SITE_KEY KANEO_CLIENT_URL KANEO_API_URL; do
  printf 'const key="%s";' "$placeholder" > "$tmp/app/apps/web/dist/assets/sign-in.js"
  tar --zstd -cf "$tmp/artifact" -C "$tmp/app" .
  digest=$(sha256sum "$tmp/artifact" | cut -d' ' -f1)
  if stage "$sha"; then echo "unresolved $placeholder"; exit 1; fi
done
echo 'artifact: exact build accepted; platform, revision, source, corruption and placeholder checks passed'
