# M19 recovery and migration rehearsal: executed record

**Status:** the local technical rehearsal passed on the M19 branch at `d2491e23` (24 migrations, 70 of 70 checks, see [the current run](#current-run-24-migrations)). **G19 is not accepted.** No independent review has been performed, and the combined campaign on the frozen integrated source has not run.

Plan and assertion inventory: [M19 verification plan](M19_VERIFICATION_PLAN.md). Objectives: [D-008](DECISIONS.md#d-008-backup-retention-and-recovery-objectives). Runbook: [Operations](OPERATIONS.md#database-backup-and-isolated-restore-runbook-m19).

## Run identity

| Item | Value |
| --- | --- |
| Source revision | `882c1ab87f88cf6f75d6c961bd8f7cd4222ade73` (clean checkout; baseline `72251f53` plus M19 tooling and documents, no product code change) |
| Command | `HARBOROPS_VERIFICATION_ROOT='E:\HarborOps-Verification\g19' bash scripts/m19/rehearse.sh` |
| Date | 2026-12-24, about 10 minutes of execution |
| Migration head | `20261112090000_M15MembershipFeedIndexes` (19 migrations) |
| PostgreSQL | repository image on `postgres:16.15-alpine3.24` |
| Result | 52 checks, 52 PASS, exit 0 |
| Evidence | `E:\HarborOps-Verification\g19\run-20261224T003201Z-882c1ab8` |

## Results

| Area | Checks | Outcome |
| --- | --- | --- |
| Fresh install and migrator re-run | F01, F02 | Head reached through `--migrate`; two further runs changed no schema, grant or row |
| Population and upgrade paths | U01 to U21 | Data added after each migration (43 tables and 115 rows at head); from each of the 19 historical points the product migrator reached head with earlier rows and hashes unchanged and schema and grants equal to a fresh install |
| Interrupted upgrade | I01, I02 | Migrator kill and database kill while blocked in the export-audit migration: 14 of 19 migrations recorded, partial schema matched that point, re-run completed with data intact |
| Backup and restore | R01, K01, X01 to X07, S01 | Backup taken during live writes; restored history, counts, hashes, schema and grants matched; 36 denied and 4 allowed role probes behaved as required; history stayed immutable; replay stayed rejected; API started with the restricted role; no password or verifier key found in backup content or logs |
| Negative controls and safeguards | N01 to N10 | Corrupted, truncated, substituted and role-incomplete backups rejected; non-empty, existing, unlabelled, reserved and unowned targets refused; tampered row, orphan row, extra grant, disabled trigger and missing role detected |
| Volume, interruption, timing | K02, X08, X09 | 400,000 added audit rows, 149,773,335-byte database, 11,211,741-byte dump, backup 7 s; restore killed mid-load left an empty target and the retry passed |
| Retention | T01 | 7 daily and 4 weekly kept from 40 synthetic days; dry run by default |

## Measured recovery

| Measurement | Value |
| --- | --- |
| Small dataset: create target, load, provision, verify | 11 s (load 6 s) |
| Volume dataset: same | 25 s (load 15 s) |
| Volume dataset including role verification (X09) | 40 s against the 1800 s objective |

These times come from one workstation with images already built and a very small dataset. They exclude noticing the failure, choosing a backup, building images and switching the application, and are not a production capacity claim.

## Down-migration survey (D01)

Recorded on populated copies; this is rollback risk, not a recovery method.

- Refused to run: M8 inbox, M16 audit, M9 worker, M10 projections, M10 correction authority, M11 exceptions, M12 export audit, M15 notifications, M13 KPIs and M15 feed indexes.
- Ran and therefore discard whatever only they store: initial bootstrap, identity, organizations, port and vessel references, voyage and container references, shipment lifecycle, assignments, integration sources and M13 report capacity (the last one defines functions only).

Recovery from a bad upgrade is a restore of the pre-upgrade backup.

## Earlier attempts (retained)

| Run | Source | Result | Cause and correction |
| --- | --- | --- | --- |
| `run-20261223T233715Z-211f92c2` | `211f92c2` | U01 failed, run stopped | Rehearsal data committed M9 effects apart from their Processed state, which the deferred database constraint correctly rejected; data now commits them together |
| `run-20261223T234550Z-3bb2e61b` | `3bb2e61b` | 48 PASS; X03, X07, S01, N04 failed | Harness faults: key decoding produced an empty string (failing X03 and making S01 match everything), the API probe used a host name outside `AllowedHosts`, and the role-removal filter did not remove the role. S01 now refuses empty search values |

Before the first run, review also found that the harness could have ignored a mid-function failure; it was corrected and a canary now refuses to start if failures are not detected.

## Findings and limits

- No product defect was found and no product source was changed.
- A plain `pg_dump` would have copied the M10 and M12 verifier keys into every backup; the backup script excludes `*_proof_keys` rows and the migration entry point re-provisions them.
- The migration entry point does not provision `harborops_projector`. Where that role exists its password is supplied separately at restore.
- Not exercised: scheduling, off-host copies, encryption of backups, point-in-time recovery, concurrent migrators, interruption at other migrations, a restore across PostgreSQL major versions and any retained volume (none was read).
- Schema text is compared after removing cast and parenthesis differences; a change consisting only of those would not be seen there.
- **Integrated rerun:** M18 adds `20261118190000_M18IncidentLifecycle` with new tables and role grants. The tooling discovers the migration, but check U02 will fail until a data seed for it is added under `scripts/m19/seed/`, and its runtime grants should get probes in `db-verify-roles.sh`.

## Extension to later migrations (2026-12-25)

The rehearsal was extended to M18, M14, the M9 reconciliation closure, the M21 claim order index and the G13 report member integrity change (24 migrations), with coverage that fails on any migration, table, column, function or grant that has no seed or declaration. The sections above describe the earlier 19-migration run and are not results for the current source.

### Current run (24 migrations)

| Item | Value |
| --- | --- |
| Source revision | `d2491e23ce52db49b88ec904d841aadc91e14bfc`, clean checkout |
| Date and command | 2026-12-25, `scripts/m19/rehearse.sh` with 400,000 volume rows |
| Result | 70 checks, 70 PASS, exit 0 |
| Upgrades | U03 to U26: from each of 24 historical points to head, 51 tables and 170 rows at head |
| Interrupted upgrades | 14 of 24 migrations recorded (I01, I02) and 20 of 24 (I03); each re-run completed with data intact |
| Role verification | 123 declared objects, 2,328 live probes over three roles, 15 row level security checks |
| Report members without foreign keys | On the restored database a member of a missing report or shipment is rejected, deleting a report takes its members, and verification detects members inserted around the triggers (X12, N07) |
| Secrets and database privileges | No secret in the configuration of any sampled restore container or in the target log (S02); restores from secret files passed (X08, X09); a changed database privilege fails verification (N16) |
| Volume dataset | 150,256,663-byte database, 11,285,839-byte dump, backup 10 s, restore 36 s or less |
| Recovery with role verification | 78 s on a machine shared with other work, so a functional check and not a timing measurement |
| Down-migration survey | 13 refuse to run, 11 run; recovery from a bad upgrade remains a restore |

Because `pg_restore` creates triggers after loading rows, report members are no longer validated during the load now that their two foreign keys are gone. The verification that `db-restore.sh` runs afterwards is what checks them.

Sealed run: `g19\archive-d2491e23-20261225T111617Z`, archive `6aaa84bd95e12a76fb37d07272aff8f4a5f0600dfbf740fc63b718dd1d8056ad`, manifest `e3b5573777c7c575b30bf90c251967760c80c707f5f3a8c5e1d0823d0c27d950`, `results.tsv` `c5e74ce77c3d560d5632920b46b56f79aa98c99e5c0674415490ddbaecb6d532`.

### Attempts before the current source

| Run | Source | Result | Cause |
| --- | --- | --- | --- |
| `run-20261224T215657Z-c0a95674` | `c0a95674` (21 migrations) | 32 PASS; F03 and R01 failed; run stopped at R01 | Harness fault: the role probe rows were joined with spaces, because Git Bash ignored `IFS` for a join that followed a here-document. The privilege comparison itself reported no difference. Fixed in `98e1807b` |
| `dev-20261225T015818Z` | `98e1807b` | Not evidence | A development helper called the check function without a command, so its PASS lines tested nothing. The rehearsal now refuses a check that has no command |
| `run-20261225T070856Z-541ef2db` | `541ef2db` (24 migrations) | 66 PASS; X12 and N07 failed; recovery 47 s | Harness fault: the invented orphan members broke `ck_m13_exception` and were rejected before reaching the triggers or the integrity query |
| `run-20261225T110140Z-e91f832a` | `e91f832a` | 38 PASS; X01 failed; run stopped at X01 | Harness fault: the restore passed every comparison, then an `EXIT` trap killed an already stopped sampler and failed the stage |

Sealed `541ef2db` run: archive `g19\archive-541ef2db-20261225T055948Z` `50ba52b1394397bc3f6e956ecd1989f50d11c67e285baa6d71698406b3d739e2`, manifest `db329c28d977ef064bf173981db52b637b9523febde7f83427e43f52300c2033`.
Sealed `e91f832a` run: archive `g19\archive-e91f832a-20261225T100559Z` `045aeb833c32eda485c76dfa686b65810517b0e97e8aedfd8d95e1b51e69cbbd`, manifest `a59075dc6959e2ede4b5f51e6ccb7e899b5d76cfd69a835875d9b7a153610f39`.

Sealed `c0a95674` run: `archive-c0a95674/evidence.tar.gz` `06805df0fb57d58d92c08db42ae74d5e22fd1e18c704bd93d985282d574f94c6`, manifest `12342e93acd9a7fc4d02c6716a999331aa307ec1a108f2c672e14c496c0629e2`.

## Evidence integrity

Files are read-only. Archive and manifest are under `E:\HarborOps-Verification\g19\archive`; the manifest covers 343 files (the rebuilt stepper binaries are excluded).

| Artifact | SHA-256 |
| --- | --- |
| `g19-20261224-evidence.tar.gz` | `b5747ed5e01e6488e443ae525e86192dbac73315844bdcb35c1fc0858184b185` |
| `g19-20261224-manifest.sha256` | `3356ce780db298ca074de9d95961538a41f8feba3386ce5475e76d32e76291cc` |
| `run-20261224T003201Z-882c1ab8/results.tsv` | `7528925be2dfba91af88fadea79c74fd49120832ff1cefa714b37722cb8add42` |
