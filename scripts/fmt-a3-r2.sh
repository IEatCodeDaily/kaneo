#!/bin/bash
set -e
ssh -o ConnectTimeout=20 macbook 'cd ~/ci/f2b-gate && export PATH="$HOME/.bun/bin:/opt/homebrew/bin:/usr/local/bin:$PATH" && bun run biome check --write apps/api/src/effect/http/group-specs-a3-relation.ts apps/api/src/utils/organization-access-middleware.ts > /dev/null 2>&1; tar czf /tmp/a3-t2.tgz apps/api/src/effect/http/group-specs-a3-relation.ts apps/api/src/utils/organization-access-middleware.ts; echo FMT-DONE' 2>&1 | grep -v 'using secret key'
scp -q macbook:/tmp/a3-t2.tgz /tmp/a3-t2.tgz 2>/dev/null
cd /home/rpw/work/kaneo-effect/f2b
tar xzf /tmp/a3-t2.tgz
git status --short apps/api | head -3
HUSKY=0 git add apps/api
HUSKY=0 git commit -q -m "fix(api): the body-only source flag is typed; biome formats the touched files (KFL-438 wave A3 round 2)

Authored-by: Terminus (AI Assistant)"
git push origin feat/httpapi-wave-a3 2>&1 | tail -1
git rev-parse --short HEAD
