#!/bin/bash
set -euo pipefail
umask 077
sha=$1 digest=$2
[[ $sha =~ ^[0-9a-f]{40}$ && $digest =~ ^[0-9a-f]{64}$ ]]
cd /mnt/deepvault/kaneo/artifacts
[[ $(findmnt -n -T . -t nfs4 -o SOURCE) == 192.168.3.1:/mnt/DeepVault/talos ]]
state=$HOME/.local/state/kaneo-entelechia
tmp=$(mktemp .incoming.XXXXXXXX)
trap 'rm -f "$tmp"' EXIT
cat > "$tmp"
[[ $(sha256sum "$tmp" | cut -d' ' -f1) == "$digest" ]]
exec 9>"$state/lock"
flock -w 60 9
[[ $(cat "$state/requested-sha") == "$sha" ]]
mv "$tmp" "$sha-$digest.tar.zst"
printf '%s\n' "$digest" > "$state/$sha.ready.tmp"
mv "$state/$sha.ready.tmp" "$state/$sha.ready"
rm "$state/requested-sha"
echo "received $sha $digest"
