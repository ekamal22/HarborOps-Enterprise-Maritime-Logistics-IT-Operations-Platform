# M22 local deployment runbook

Deploys, upgrades, rolls back and removes the hardened local profile fixed by [D-007](DECISIONS.md#d-007-hosting-account-and-budget-ceiling). The accepted default `compose.yaml` is separate and unchanged. Verification: [M22 plan and record](M22_VERIFICATION_PLAN_AND_RECORD.md).

## Profile

| Property | Setting |
| --- | --- |
| Files | `deploy/local/compose.yaml`, `start.sh` (container entry point), `check-profile.mjs` (refuses settings, mounts, secrets, entry points and variables that are not on its lists), `deploy.sh` |
| Published | The web port only, on `127.0.0.1`. The API is reached through the web service; the database is not published |
| Networks | Database, API and worker on an internal network with no outbound route; the web service also joins the network used for publishing |
| Containers | Numeric non-root users, read-only root filesystem, writable paths only in memory or data volumes, all capabilities dropped, no new privileges, core dumps off |
| Limits | Memory, processor and process limits on every service; logs capped at 3 files of 10 MB for each container |
| Images | Built locally, never pulled at start or pushed. Base images are pinned by digest; the resulting image IDs are recorded and checked at every start |
| Secrets | Files in the deployment home, mounted only into the services that need them. They are absent from container configuration and logs, also during a restore. `secrets/` and `backups/` are open only to the account that ran `init`, and to SYSTEM on Windows; every command checks this and stops if it is not so |
| Off by default | Tracking worker, projector, exception evaluator, notification delivery, telemetry export and the public demonstration |
| On by default | Removal of expired report snapshots (M13). The profile check refuses to start with it switched off |

The operating system packages inside the images come from the distribution at build time, so two builds of one revision can differ. The image IDs recorded for a release, not the revision alone, identify what ran.

## Requirements

Docker Desktop or Docker Engine with Compose, Git (Git Bash on Windows), Node.js and curl. About 2.5 GB of memory for the running containers at their limits. The first build downloads base images and packages. Keep the deployment home on E: ([storage policy](LOCAL_STORAGE_POLICY.md)) and outside any git checkout. Run every command from a clean checkout of the revision concerned.

## First deployment

```bash
bash deploy/local/deploy.sh init   --home /e/<deployment-home> --project ho-<name> [--port 5190] [--subnet 172.30.190]
bash deploy/local/deploy.sh deploy --home /e/<deployment-home>
```

`init` generates the five secrets. To supply your own, replace the files under `secrets/` before `deploy`: three passwords of at least 24 letters, digits, `_` or `-`, and two different keys that are base64 of 32 bytes. Example values, repeated values and malformed values are refused by the script and again by each container. Project names starting with `harborops` belong to the retained stack and are refused.

`init` creates `secrets/` and `backups/` itself and restricts both: mode 0700 on Linux and macOS, an access list without inheritance on Windows. If that fails it writes no secret. It changes no other permissions. Release records, scripts and settings elsewhere in the home keep the permissions of the place you chose, and on a Windows data drive these often let other accounts write. Put the home in a directory that only you can write to if other people use the computer. Administrators can always gain access, and Docker access is equivalent to reading the secrets.

A project name can be used by one deployment home. `init` and every command that acts on containers or data stop if a container, network, volume or image with that name was not created from this home, and list what they found.

`--disposable` marks the data volumes as deletable without being named. Use it for rehearsals only.

Create the first account and organization (the password is read from the terminal):

```bash
H=/e/<deployment-home>; R=$(sed -n 's/^HARBOROPS_RELEASE=//p' $H/current.env)
C="docker compose --env-file $H/current.env -f $H/releases/$R/compose.yaml"
$C run --rm --no-deps -e HARBOROPS_ALLOW_ACCOUNT_CLI=true api --account-cli provision EMAIL DISPLAY_NAME
$C run --rm --no-deps -e HARBOROPS_ALLOW_ORGANIZATION_CLI=true api --organization-cli bootstrap SLUG DISPLAY_NAME EMAIL
```

In Git Bash write the paths as `E:/...`, because Docker does not understand `/e/...`.

## Daily operation

| Task | Command |
| --- | --- |
| Start, stop | `deploy.sh start --home DIR`, `deploy.sh stop --home DIR` |
| Check health, image identity and the published address | `deploy.sh verify --home DIR` |
| Show the release, containers and volumes | `deploy.sh status --home DIR` |
| Daily backup (D-008) | `bash DIR/releases/<release>/recovery/db-backup.sh --container <project>-postgres-1 --out DIR/backups` |

The tracking worker stays off while the M9 transport-backlog hold applies ([Operations](OPERATIONS.md)). An approved controlled use starts it with `$C --profile worker up -d --no-build worker`; an upgrade stops it and does not start it again.

## Upgrade

Check out the new revision and run `deploy.sh build` (optional, shortens the interruption) and then `deploy.sh upgrade --home DIR`. The script builds the images, stops the services that write, takes a verified [M19 backup](OPERATIONS.md), records its hash, applies migrations and starts the new release. Each release keeps a copy of its own recovery scripts, because they declare the schema and roles of their revision. If the backup fails, the previous release is started again. If the new release does not start, it stays selected and only `rollback` or `start` is accepted, also when the same release worked at an earlier time.

If the **first** deployment fails there is no earlier release to return to. Its volumes hold no business data: run `teardown` with `--volume` for each volume it lists, then `deploy` the corrected revision.

## Rollback

`deploy.sh rollback --home DIR` returns to the release before the last upgrade, once. It compares the applied migrations with those of the earlier release. If the database is stopped, it starts only the database for this, and stops it again if the command is refused:

| Situation | Effect on data |
| --- | --- |
| No schema change since that release | The same volume is used. Everything written after the upgrade is kept. `--restore-backup` is refused |
| The schema cannot be read | Refused, with or without `--restore-backup`. Correct the cause first |
| The schema changed | Refused unless `--restore-backup` is given. The pre-upgrade backup is then restored and verified in a **new** volume. The upgraded volume is left as it is and named in the output |

For a volume that is not disposable, both methods also need `--volume <current database volume>`; the error message prints the name. A restore starts with a new key ring, so everybody signs in again.

After a restore, writes made between the upgrade and the rollback exist only in the kept volume. Credentials, memberships or accounts revoked in that period are active again and must be revoked again before use ([D-008](DECISIONS.md)). If the restore fails or is interrupted, the container, network and volume of that attempt are removed, the upgraded release remains selected, and `deploy.sh start` brings it back. If the command was killed, the next command removes them, identified by the label of that attempt; then `rollback` can be repeated.

### Schema changes that cannot be rolled back in place

The scripts never run a down migration. **Any** added migration means that rollback is a restore. The reason differs by migration:

| Behaviour of the down migration | Migrations |
| --- | --- |
| Refuses once its records exist, so an in-place downgrade is impossible | M8 tracking inbox, M16 audit entries, M9 worker, M10 projections, M10 correction authority, M11 exceptions, M12 export audit, M15 notifications, M15 feed indexes, M13 KPIs, M18 incidents, M14 port coordinates, M9 reconciliation closure |
| Runs but discards everything only it stores | Initial bootstrap, identity, organizations, port and vessel references, voyage and container references, shipment lifecycle, assignments, integration sources |
| Runs without losing rows (functions, triggers, constraints or indexes only) | M13 tenant report capacity, M13 member set integrity, M21 tracking claim order |

The entries for M18 incidents, M14 port coordinates, M9 reconciliation closure, M13 member set integrity and M21 tracking claim order are stated from their source. The others were executed on populated copies in the M19 rehearsal (`docs/M19_EXECUTED_VERIFICATION.md`).

## Teardown

`deploy.sh teardown --home DIR` removes containers and networks, and the volumes of a project created with `--disposable`. Volumes that are not disposable are kept and listed; `start` brings the system back. To delete data, name each volume: `--volume NAME`. A volume of another project is refused and nothing is removed. `--images` also deletes the images of the recorded releases. Compose cannot delete the volumes, even with `down -v`. Secrets, release records and backups in the deployment home are never deleted by the script.

## When something fails

| Message | Action |
| --- | --- |
| `start refused: secret ...` | Correct the named file under `secrets/` |
| `profile refused: ...` | The saved Compose file was changed. Restore `releases/<release>/compose.yaml` from that revision |
| `the release images are not the recorded ones` | An image was deleted or rebuilt under the same name. Check out that revision, delete `releases/<release>/images.txt` and run `build` |
| `another command is using ...` | If no command is running, remove the `.lock` directory named in the message |
| `... is not private` | Remove the access of other accounts to that directory and its files, then repeat |
| `the project name ... is in use` | Remove the listed resources where they were created, or use another project name |
| `the schema in volume ... cannot be read` | Run `start` and read the output and the database log. Nothing was restored or changed |
| `ho-restore-... exists and does not belong to this restore` | Another tool created it. Remove it there and repeat |
| Address or port already in use | Run `teardown` without `--volume` (data that is not disposable is kept), change `PORT` or `SUBNET` in `profile.env` and the matching `HARBOROPS_WEB_PORT` or `HARBOROPS_SUBNET` in `current.env`, then run `start` |

## Public demonstration

Off. `node deploy/check-demo-policy.mjs` fails if the policy is enabled, a budget or authorization appears, or a repository file contains hosting configuration, a known publishing command or a Compose port open beyond loopback. It searches every script, workflow, Makefile, Dockerfile and Compose file for the commands and port forms listed in it. It cannot recognise a command that is assembled at run time or a tool it does not list, so it supports a review and does not replace one. It runs in `scripts/m22/check-static.sh`; no workflow runs it. D-007 lists what must be authorized first.
