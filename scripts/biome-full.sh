#!/bin/bash
# Surface ALL biome diagnostics (CI truncates at 20; find the error-level one)
export PATH="$HOME/.bun/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"
cd ~/ci/f2b-gate || exit 9
git status --short 2>/dev/null | head -2
bun run biome ci . --max-diagnostics=300 > /tmp/biome-all.log 2>&1
echo "rc=$?"
grep -a "lint/\|assist/" /tmp/biome-all.log | grep -aE "wave-a2|group-specs-a2|group-factory|helpers/database|spec" | head -8
echo "--- error-severity markers:"
grep -a -B2 "✖" /tmp/biome-all.log | grep -aE "lint/|\.ts|\.mjs" | head -6
echo "--- total:"
grep -ac "lint/\|assist/" /tmp/biome-all.log
tail -4 /tmp/biome-all.log
echo PROBE-DONE
