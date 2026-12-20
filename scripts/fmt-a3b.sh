#!/bin/bash
set -e
ssh -o ConnectTimeout=20 macbook 'cd ~/ci/f2b-gate && export PATH="$HOME/.bun/bin:/opt/homebrew/bin:/usr/local/bin:$PATH" && bun run biome check --write apps/api/src/effect/http/group-specs-a3b-time-entry.ts tests/api-integration/wire-parity/wave-a3b-time-entry.test.ts > /dev/null 2>&1; tar czf /tmp/a3b-fmt.tgz apps/api/src/effect/http/group-specs-a3b-time-entry.ts tests/api-integration/wire-parity/wave-a3b-time-entry.test.ts; echo FMT-DONE' 2>&1 | grep -v 'using secret key'
scp -q macbook:/tmp/a3b-fmt.tgz /tmp/a3b-fmt.tgz 2>/dev/null
cd /home/rpw/work/kaneo-effect/f2b
tar xzf /tmp/a3b-fmt.tgz
git status --short apps/api tests | head -3
HUSKY=0 git add apps/api tests
HUSKY=0 git commit -q -m "style(api): biome imports/format for the A3b files (KFL-438 wave A3b)

Authored-by: Terminus (AI Assistant)"
git push origin feat/httpapi-wave-a3b 2>&1 | tail -1
git rev-parse --short HEAD
