#!/bin/bash
# biome-write the helper (import order) + ship back
export PATH="$HOME/.bun/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"
cd ~/ci/f2b-gate || exit 9
bun run biome check --write tests/api-integration/helpers/database.ts > /dev/null 2>&1
tar czf /tmp/db-helper2.tgz tests/api-integration/helpers/database.ts
echo WRITE-DONE
