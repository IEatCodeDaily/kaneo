#!/bin/bash
# Why does the gate biome flag group-factory while main CI is green?
export PATH="$HOME/.bun/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"
cd ~/ci/f2b-gate || exit 9
bun run biome ci apps/api/src/effect/http/group-factory.ts > /tmp/biome-factory.log 2>&1
echo "factory_rc=$?"
grep -ac "noExplicitAny" /tmp/biome-factory.log
cd ~/ci/f2b-gate && bun run biome ci apps/api > /tmp/biome-api.log 2>&1
echo "api_rc=$?"
grep -ac "noExplicitAny" /tmp/biome-api.log
echo BIOME-DONE
