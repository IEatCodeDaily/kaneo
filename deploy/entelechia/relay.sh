#!/bin/bash
# Control host: both existing SSH routes, no new access from Talos to fxbuilder.
set -euo pipefail
ssh=(ssh -oBatchMode=yes -oStrictHostKeyChecking=yes -oConnectTimeout=10 -oServerAliveInterval=30)
state=.local/state/kaneo-entelechia
builder=/srv/fxbuilder-storage/scratch/kaneo-builder
sha=$("${ssh[@]}" talos "cd $state && if test -f requested-sha; then cat requested-sha; fi")
[[ -n $sha ]] || exit 0
[[ $sha =~ ^[0-9a-f]{40}$ ]]
receipt=$("${ssh[@]}" fxbuilder "timeout 2100 bash $builder/build-artifact.sh $sha")
digest=${receipt%% *}
[[ $digest =~ ^[0-9a-f]{64}$ ]]
"${ssh[@]}" fxbuilder "cat $builder/latest.zst" |
  "${ssh[@]}" talos "bash .local/bin/kaneo-receive $sha $digest"
