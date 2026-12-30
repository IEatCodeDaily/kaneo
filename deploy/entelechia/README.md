# Stellarc internal deployment

The public image is separate. Neither deployment slot nor the runtime environment
lives on NFS. No builder needs database credentials or SSH access to Talos.

* Talos: private `/mnt/deepvault/kaneo/{main.git,artifacts,backups}` on the Talos export.
  Create `main.git` with `git init --bare main.git`, then
  `git -C main.git remote add -t main origin https://github.com/IEatCodeDaily/kaneo.git`.
  `git -C main.git fetch --depth=1 --no-tags origin main` must populate `origin/main`.
  A plain bare clone does not install that remote-tracking refspec.
  Install `deploy-main.sh`, `receive.sh` and `stage-artifact.sh` in `~/.local/bin`
  as `kaneo-deploy-main`, `kaneo-receive` and `kaneo-stage`, mode 0700. Keep
  `kaneo-entelechia-deploy.{service,timer}` in the user systemd directory.
* fxbuilder: install `build-artifact.sh` in the private directory
  `/srv/fxbuilder-storage/scratch/kaneo-builder` and the pinned Linux Bun in
  `bin/bun` there. Node is in `~/.local/bin`. The build holds the existing
  `~/.cache/kaneo-hx/lock`. Exit 75 means busy or low capacity: retry later.
  Only Turbo outputs use `/mnt/deepvault/cache/kaneo-turbo`; dependency links
  and scratch stay on the builder disk.
* Control host: install `relay.sh` as `~/.local/bin/kaneo-relay` and
  `kaneo-relay.{service,timer}` in the user systemd directory. The user manager
  needs noninteractive, host-key-checked SSH to both `talos` and `fxbuilder`.
  Reload each user manager and enable its timer with `systemctl --user enable --now`.

The Talos timer records a CI-approved SHA in `~/.local/state/kaneo-entelechia/requested-sha`.
The relay passes only that SHA. The builder fetches public main independently,
checks the pin, and returns a complete Linux runtime tree over SSH. The internal
self-hosted browser build uses the Entelechia origin with no Turnstile key; a
configured key or conflicting URL on Talos must stop deployment. The relay
publishes to DeepVault under the deployment lock. Requests expire after one
hour and an invalid transfer receipt is retried once.
The digest travels separately to local Talos state. The next timer tick checks
main, CI, Bun, digest and embedded revision, stages locally, creates a dated
PostgreSQL dump and reads it back before switching services. A failed cutover
restores the prior slot, not the database. A database restore requires separate
operator approval. If NFS or the relay is unavailable the old processes keep running.

Run `bash deploy/entelechia/test-artifact.sh` and `shellcheck deploy/entelechia/*.sh`.
Inspect `journalctl --user -u kaneo-relay` on the control host and
`journalctl --user -u kaneo-entelechia-deploy` on Talos. After resolving a failure,
move the matching `failed-sha` aside under the deployment lock. For a rejected
build, also move its `$SHA.ready` aside to request a fresh artifact. If the units
were manually repointed, first restore both to `deployed-tree`; the timer refuses
to recycle a slot when their paths differ or are outside the two managed slots.
Start `kaneo-entelechia-deploy.service` and verify both services. Keep
`deployed-sha` and `deployed-tree` intact.
