#!/bin/bash
# Unpack only into a fresh local candidate. The digest arrives separately over SSH.
set -euo pipefail
archive=$1 digest=$2 revision=$3 dest=$4 bun=$5 source_hash=$6
[[ $digest =~ ^[0-9a-f]{64}$ && $revision =~ ^[0-9a-f]{40}$ ]]
[[ -d $dest && ! -L $dest && -z $(ls -A "$dest") ]]
# Pin the verified bytes locally, so no further NFS read can change the payload.
local_copy=$(mktemp "${dest%/*}/.bundle.XXXXXXXX")
trap 'rm -f "$local_copy"' EXIT
cp "$archive" "$local_copy"
[[ $(sha256sum "$local_copy" | cut -d' ' -f1) == "$digest" ]]
tar --zstd --no-same-owner -xf "$local_copy" -C "$dest"
cd "$dest"
[[ $(cat .revision) == "$revision" && -s bun.lock && -s apps/api/dist/index.js && -s apps/web/dist/index.html ]]
[[ $(cat .platform) == "$(uname -sm) $(getconf GNU_LIBC_VERSION) bun@$bun" ]]
[[ $(cat .source-sha256) == "$source_hash" ]]
[[ -s apps/api/drizzle/meta/_journal.json && -s apps/web/vite.config.ts ]]
if grep -Eq '"KANEO_[A-Z_]+"' apps/web/dist/assets/*.js; then exit 1; else [[ $? == 1 ]]; fi
