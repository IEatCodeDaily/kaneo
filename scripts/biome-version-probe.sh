#!/bin/bash
# Which biome is installed vs pinned, and what is render.mjs:1100?
export PATH="$HOME/.bun/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"
cd ~/ci/f2b-gate || exit 9
echo "--- installed biome version:"
bun run biome --version 2>/dev/null | head -1
echo "--- pinned in package.json:"
grep -A1 '"@biomejs/biome"' package.json | head -3
echo "--- render.mjs 1098-1102:"
sed -n '1098,1102p' tests/ui-render/render.mjs
echo "--- git diff vs origin/main for render.mjs:"
git diff origin/main -- tests/ui-render/render.mjs | head -4
echo PROBE-DONE
