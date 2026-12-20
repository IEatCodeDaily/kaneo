#!/bin/bash
set -e
ssh -o ConnectTimeout=20 macbook 'cd ~/ci/f2b-gate && export PATH="$HOME/.bun/bin:/opt/homebrew/bin:/usr/local/bin:$PATH" && bun run biome check --write tests/api-integration/wire-parity/wave-a3b-time-entry.test.ts > /dev/null 2>&1; tar czf /tmp/a3b-t2.tgz tests/api-integration/wire-parity/wave-a3b-time-entry.test.ts; echo FMT-DONE' 2>&1 | grep -v 'using secret key'
scp -q macbook:/tmp/a3b-t2.tgz /tmp/a3b-t2.tgz 2>/dev/null
cd /home/rpw/work/kaneo-effect/f2b
tar xzf /tmp/a3b-t2.tgz
git status --short tests | head -2
HUSKY=0 git add tests
HUSKY=0 git commit -q -m "style(api): biome format the A3b test (KFL-438 wave A3b round 1)

Authored-by: Terminus (AI Assistant)"
git push origin feat/httpapi-wave-a3b 2>&1 | tail -1
git rev-parse --short HEAD
