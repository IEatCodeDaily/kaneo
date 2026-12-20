#!/bin/bash
set -e
cd /home/rpw/work/kaneo-effect/f2b
git push origin feat/httpapi-wave-a3c 2>&1 | tail -1
cat > /home/rpw/work/kaneo-effect/f2b/pr-a3c-body.md <<'PRBODY'
F2-final wave A3c (KFL-438): the invitation group (2 user-scoped routes, no org middleware) declared through the group factory.

- GET /pending reads the verified user off the raw context (the executor's core inputs gain the context shim); the hono face's emailVerified gate returns an empty list - replayed.
- GET /:id is the public invitation-details lookup (plain async controllers wrapped in Effect.promise like the hono face's Effect.promise runRoute).

Parity suite (wave-a3c-invitation.test.ts): the pending list shape, the unverified-member gate, and the nonexistent-id details face.

Gate receipt on the head: integration 51 files / 386 cases green (f2b-gate-20261220-024451), coverage 1799 held, census 236/65, api tsc at base, web 0, bunrt green.

Ticket: https://kaneo.entelechia.cloud/dashboard/organization/nevrlabs/board/KFL/task/rhlfvmk5i3qwo1q60vzkpo2l

Authored-by: Terminus (AI Assistant)
PRBODY
cd /home/rpw/personal/kaneo/repo
gh pr create -R IEatCodeDaily/kaneo --base main --head feat/httpapi-wave-a3c --title "feat(api): F2-final wave A3c - invitation wire parity (KFL-438)" --body-file /home/rpw/work/kaneo-effect/f2b/pr-a3c-body.md 2>&1 | tail -1
sleep 60
RUN=$(gh run list -R IEatCodeDaily/kaneo --branch feat/httpapi-wave-a3c --limit 1 --json headSha,databaseId --jq '.[0] | select(.headSha | startswith("7639efc9")) | .databaseId')
echo "run=$RUN"
until [ "$(gh run view $RUN -R IEatCodeDaily/kaneo --json status --jq .status 2>/dev/null)" = "completed" ]; do
  sleep 45
done
gh run view $RUN -R IEatCodeDaily/kaneo --json conclusion --jq '"CI " + .conclusion'
