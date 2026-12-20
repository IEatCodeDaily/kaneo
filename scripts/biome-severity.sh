#!/bin/bash
# Show the exact diagnostic severity + summary of the last full-workspace run
grep -a -B2 -A12 "render.mjs:1100" /tmp/f2b-biome-ci.log | head -20
echo "--- severity markers in the block:"
grep -a "render.mjs:1100" -A2 /tmp/f2b-biome-ci.log | grep -aE "^  ⚠|^  ✖|×" | head -2
echo "--- tail summary:"
tail -6 /tmp/f2b-biome-ci.log
echo "--- count of fixable vs error markers:"
grep -ac "FIXABLE" /tmp/f2b-biome-ci.log
grep -ac "✖" /tmp/f2b-biome-ci.log
echo DONE
