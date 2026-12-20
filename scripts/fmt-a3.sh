#!/bin/bash
# lint-fix: the wire local + the Mac-side biome format
set -e
cd /home/rpw/work/kaneo-effect/f2b
python3 fix-lint2.py
rm fix-lint2.py
scp -q apps/api/src/effect/http/group-factory.ts macbook:~/ci/f2b-gate/apps/api/src/effect/http/ 2>/dev/null
ssh -o ConnectTimeout=20 macbook 'cd ~/ci/f2b-gate && export PATH="$HOME/.bun/bin:/opt/homebrew/bin:/usr/local/bin:$PATH" && bun run biome check --write apps/api/src/effect/http/group-specs-a3-relation.ts apps/api/src/utils/organization-access-middleware.ts apps/api/src/effect/http/group-factory.ts > /dev/null 2>&1; tar czf /tmp/a3-fmt.tgz apps/api/src/effect/http/group-specs-a3-relation.ts apps/api/src/utils/organization-access-middleware.ts apps/api/src/effect/http/group-factory.ts; echo FMT-DONE' 2>&1 | grep -v 'using secret key'
scp -q macbook:/tmp/a3-fmt.tgz /tmp/a3-fmt.tgz 2>/dev/null
tar xzf /tmp/a3-fmt.tgz
git status --short apps/api | head -4
