#!/bin/bash
# Single-file vitest for wave-a2b (fast iteration)
export PATH="$HOME/.bun/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"
docker rm -f kaneo-f2b-pg >/dev/null 2>&1
cd ~/ci/f2b-gate || exit 9
bun install --frozen-lockfile > /dev/null 2>&1
bun run build > /dev/null 2>&1
docker run -d --name kaneo-f2b-pg -e POSTGRES_DB=kaneo_f2b_test -e POSTGRES_USER=postgres -e POSTGRES_PASSWORD=postgres -p 127.0.0.1:5502:5432 postgres:16 >/dev/null
for i in $(seq 1 30); do
  docker exec kaneo-f2b-pg pg_isready -U postgres -d kaneo_f2b_test >/dev/null 2>&1 && break
  sleep 1
done
cd apps/api || exit 9
RUNNER="vitest"
DATABASE_URL="postgresql://postgres:postgres@127.0.0.1:5502/kaneo_f2b_test" ./node_modules/.bin/"$RUNNER" run --config vitest.integration.config.ts ../../tests/api-integration/wire-parity/wave-a2b.test.ts > /tmp/a2b-single.log 2>&1
echo "rc=$?"
grep -a -m3 -A12 "AssertionError\|Error:" /tmp/a2b-single.log | head -34
docker rm -f kaneo-f2b-pg >/dev/null 2>&1
echo SINGLE-DONE
