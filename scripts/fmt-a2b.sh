#!/bin/bash
# biome-write the two new A2b files + ship back
export PATH="$HOME/.bun/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"
cd ~/ci/f2b-gate || exit 9
bun run biome check --write apps/api/src/effect/http/group-specs-a2b.ts tests/api-integration/wire-parity/wave-a2b.test.ts > /dev/null 2>&1
tar czf /tmp/a2b-fmt.tgz apps/api/src/effect/http/group-specs-a2b.ts tests/api-integration/wire-parity/wave-a2b.test.ts
echo WRITE-DONE
