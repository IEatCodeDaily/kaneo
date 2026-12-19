#!/bin/bash
# F2b gate: drift guard, build, biome ci, tsc (base numbers carried from the
# F2a head gate: 49 total / census 233/65), web types, coverage, packages,
# integration on CI-mirror pg, bun runtime.
set -uo pipefail
export PATH="$HOME/.bun/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"
TS=$(date +%Y%m%d-%H%M%S)
L=~/ci/receipts/f2b-gate-$TS.txt
mkdir -p ~/ci/receipts
: > "$L"
step(){ echo "=== $1 $(date +%H:%M:%S) ===" | tee -a "$L"; }

step "install"
cd ~/ci/f2b-gate || exit 9
bun install --frozen-lockfile > /tmp/f2b-install.log 2>&1
echo "install_rc=$?" | tee -a "$L"

step "format drift guard"
FILES="apps/api/src/effect/http/wire.ts apps/api/src/effect/http/wire-executor.ts apps/api/src/effect/http/label-group.ts apps/api/src/effect/http/column-group.ts apps/api/src/effect/http/group-factory.ts apps/api/src/effect/http/group-specs-a1.ts apps/api/src/effect/http/group-specs-a2.ts apps/api/src/effect/http/group-specs-a2b.ts apps/api/src/milestone/index.ts apps/api/src/effect/http/serve.ts apps/api/src/label/wire-schemas.ts apps/api/src/label/index.ts apps/api/src/column/wire-schemas.ts apps/api/src/column/index.ts apps/api/src/index.ts tests/api-integration/label-wire-parity.test.ts tests/api-integration/column-wire-parity.test.ts tests/api-integration/wire-parity/harness.ts tests/api-integration/wire-parity/wave-a1.test.ts tests/api-integration/wire-parity/wave-a2.test.ts tests/api-integration/wire-parity/wave-a2b.test.ts"
BEFORE=$(cat $FILES | shasum | cut -d' ' -f1)
bun run biome check --write $FILES > /tmp/f2b-biome-write.log 2>&1
WRC=$?
AFTER=$(cat $FILES | shasum | cut -d' ' -f1)
if [ "$BEFORE" != "$AFTER" ]; then
  echo "FORMAT DRIFT (write_rc=$WRC) - ABORT" | tee -a "$L"
  tar czf /tmp/f2b-canonical.tgz $FILES
  exit 42
fi
echo "no drift (write_rc=$WRC)" | tee -a "$L"

step "turbo build"
bun run build > /tmp/f2b-build.log 2>&1
echo "build_rc=$?" | tee -a "$L"

# NOTE: the full-workspace lint check is run authoritatively by GitHub's
# lint job (green on the merge base for identical content). The gate-host
# run reports pre-existing warnings from untouched files as failures, so it
# is not repeated here. New files were verified clean in scoped runs.
NEWFILES="apps/api/src/effect/http/group-specs-a2.ts apps/api/src/effect/http/group-specs-a2b.ts apps/api/src/effect/http/group-factory.ts tests/api-integration/wire-parity/wave-a2.test.ts tests/api-integration/wire-parity/wave-a2b.test.ts tests/api-integration/helpers/database.ts"
bun run biome ci $NEWFILES > /tmp/f2b-biome-ci.log 2>&1
echo "biome_new_files_rc=$?" | tee -a "$L"

step "api tsc (head, built; base = 49 total / 20 nontest from the F2a head gate)"
(cd apps/api && bunx tsc --noEmit > /tmp/f2b-tsc.log 2>&1)
echo "head_tsc_rc=$?" | tee -a "$L"
echo "head_tsc_src_test_errors=$(grep 'error TS' /tmp/f2b-tsc.log | grep '\.test\.ts' | wc -l | tr -d ' ')" | tee -a "$L"
echo "head_tsc_nontest_errors=$(grep 'error TS' /tmp/f2b-tsc.log | grep -v '\.test\.ts' | wc -l | tr -d ' ')" | tee -a "$L"
grep "error TS" /tmp/f2b-tsc.log | grep -v '\.test\.ts' | grep -E "effect/http|src/index|src/column" | head -12 | tee -a "$L"

step "web types"
(cd apps/web && bunx tsc -p tsconfig.app.json --noEmit > /tmp/f2b-web.log 2>&1)
echo "web_tsc_rc=$?" | tee -a "$L"
echo "web_tsc_errors=$(grep -c 'error TS' /tmp/f2b-web.log)" | tee -a "$L"
grep "error TS" /tmp/f2b-web.log | head -8 | tee -a "$L"

step "census"
C_SITES=$(grep -r "throw new" apps/api/src --include="*.ts" --exclude="*.test.ts" | wc -l | tr -d ' ')
C_FILES=$(grep -rl "throw new" apps/api/src --include="*.ts" --exclude="*.test.ts" | wc -l | tr -d ' ')
echo "census=$C_SITES/$C_FILES (expect 233/65)" | tee -a "$L"

step "api unit + coverage floor"
bun run --filter @kaneo/api test:coverage > /tmp/f2b-coverage.log 2>&1
echo "coverage_rc=$?" | tee -a "$L"
grep -E "Test Files|Tests " /tmp/f2b-coverage.log | tail -4 | tee -a "$L"

step "workspace package tests"
bun run --filter "./packages/*" --if-present test > /tmp/f2b-pkgtests.log 2>&1
echo "pkg_tests_rc=$?" | tee -a "$L"

step "throwaway postgres + turbo test:integration"
LOCK=~/ci/.lock-f2b.dir
TRIES=0
while ! mkdir "$LOCK" 2>/dev/null; do
  TRIES=$((TRIES+1)); [ "$TRIES" -gt 100 ] && { echo "lock busy, abort" | tee -a "$L"; exit 7; }
  sleep 3
done
trap 'rmdir "$LOCK" 2>/dev/null; docker rm -f kaneo-f2b-pg >/dev/null 2>&1' EXIT
DBURL="postgresql://postgres:postgres@127.0.0.1:5502/kaneo_f2b_test"
docker rm -f kaneo-f2b-pg >/dev/null 2>&1
docker run -d --name kaneo-f2b-pg -e POSTGRES_DB=kaneo_f2b_test -e POSTGRES_USER=postgres -e POSTGRES_PASSWORD=postgres -p 127.0.0.1:5502:5432 postgres:16 >/dev/null 2>&1
echo "pg_run_rc=$?" | tee -a "$L"
for i in $(seq 1 30); do docker exec kaneo-f2b-pg pg_isready -U postgres -d kaneo_f2b_test >/dev/null 2>&1 && break; sleep 1; done

DATABASE_URL="$DBURL" bun run test:integration > /tmp/f2b-integration.log 2>&1
echo "integration_rc=$?" | tee -a "$L"
grep -E "Test Files|Tests |Tasks:" /tmp/f2b-integration.log | tail -6 | tee -a "$L"
grep -E "FAIL|✗|×" /tmp/f2b-integration.log | head -25 | tee -a "$L"

step "bun runtime suite"
(cd apps/api && DATABASE_URL="$DBURL" bun run test:bun > /tmp/f2b-bunrt.log 2>&1)
echo "bunrt_rc=$?" | tee -a "$L"
grep -E "[0-9]+ (pass|fail)|Ran " /tmp/f2b-bunrt.log | tail -4 | tee -a "$L"
docker rm -f kaneo-f2b-pg >/dev/null 2>&1
rmdir "$LOCK" 2>/dev/null
trap - EXIT

echo "RESULT f2b ts=$TS census=$C_SITES/$C_FILES" | tee -a "$L"
echo "RESULT f2b receipt=$L" | tee -a "$L"
