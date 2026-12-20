#!/bin/bash
# Format the helper + ship it back ( invoked via bash /tmp/fmt-helper.sh )
export PATH="$HOME/.bun/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"
cd ~/ci/f2b-gate || exit 9
bun run biome check --write tests/api-integration/helpers/database.ts > /dev/null 2>&1
echo "write_rc=$?"
tar czf /tmp/db-helper-fmt.tgz tests/api-integration/helpers/database.ts
echo FMT-DONE
