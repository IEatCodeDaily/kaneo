#!/bin/bash
export PATH="$HOME/.bun/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"
docker rm -f kaneo-f2b-pg >/dev/null 2>&1
cd ~/ci/f2b-gate || exit 9
docker run -d --name kaneo-f2b-pg -e POSTGRES_DB=kaneo_f2b_test -e POSTGRES_USER=postgres -e POSTGRES_PASSWORD=postgres -p 127.0.0.1:5502:5432 postgres:16 >/dev/null
for i in $(seq 1 30); do
  docker exec kaneo-f2b-pg pg_isready -U postgres -d kaneo_f2b_test >/dev/null 2>&1 && break
  sleep 1
done
cd apps/api || exit 9
DATABASE_URL="postgresql://postgres:postgres@127.0.0.1:5502/kaneo_f2b_test" ./node_modules/.bin/vitest run --config vitest.integration.config.ts ../../tests/api-integration/session-client-ip.test.ts ../../tests/api-integration/notification-unread.test.ts ../../tests/api-integration/account-deletion-policy.test.ts > /tmp/a3d-iso.log 2>&1
echo "iso_rc=$?"
grep -a -m1 -E "Tests  |Test Files" /tmp/a3d-iso.log | sed 's/\x1b\[[0-9;]*m//g'
docker rm -f kaneo-f2b-pg >/dev/null 2>&1
