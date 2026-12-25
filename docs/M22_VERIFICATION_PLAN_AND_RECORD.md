# M22 verification plan and record

**Status:** implemented on a feature branch. **G22 is not accepted.** The rehearsal below ran on a temporary combination of unmerged branches and must be repeated on the integrated revision. A delegated internal review of `5136bb82` raised eleven findings; their results are below. It was neither external nor signed, and it has not been repeated on the corrected revision.

Decision: [D-007](DECISIONS.md#d-007-hosting-account-and-budget-ceiling). Operation: [M22 runbook](M22_DEPLOYMENT_RUNBOOK.md).

## Dependencies

The profile needs the unprivileged web image and nginx 1.30.9 from the M20-04 fixes, and the backup and restore scripts under `scripts/m19` from M19, in the version that reads secrets from files (`c2812529` or later); `build` refuses older ones. Without M20-04 the digest pin test fails, because the older web base image has no pin, and the web container cannot start. Both are intended signals.

## Assertions by work package

| Package | Assertions | Command |
| --- | --- | --- |
| M22-01 | D-007 recorded with ceiling, reviewed terms, egress and shutdown | Document review; policy file check D08 |
| M22-02 | S01 to S08, A01 to A10, P01 to P39, E01 to E15, D01 to D07, D09 to D15 (configuration, access and negative controls); L01 to L14, S01 (running system) | `scripts/m22/check-static.sh`; `scripts/m22/rehearse.sh run` |
| M22-03 | 3 policy tests and D08 | `node --test web/tests/deployment-policy.test.mjs`; `node deploy/check-demo-policy.mjs` |
| M22-04 | U01 to U05, R01 to R13, T01 to T05 | `scripts/m22/rehearse.sh run` |

Each negative control passes only if the command fails for the expected reason. The rehearsal works on a clone and adds three commits there: an extra additive migration, a revision without a schema change, and a revision whose migration step fails. It uses real sign-in and tenant writes through the published port, and compares the row count and content hash of every table except the two verifier key tables.

## Commands

```bash
export HARBOROPS_VERIFICATION_ROOT='E:\HarborOps-Verification\g22'
node --test web/tests/deployment-policy.test.mjs
bash scripts/m22/check-static.sh
bash scripts/m22/rehearse.sh build     # four revisions, images only
bash scripts/m22/rehearse.sh run
```

A clean checkout is required for the rehearsal. It creates only `ho-m22-*` and `ho-restore-m22-a` resources and removes them on exit.

## Executed 2026-12-25 (corrected revision)

Source: temporary merge `0b6391ef` of the integration branch at `2985b53d`, M19 at `c2812529` and this branch at `3253be4a`. There were no conflicts. The merge was not published. Later commits on this branch change documentation only.

| Check | Result |
| --- | --- |
| Configuration, access, secret and argument checks (`check-static.sh`) | 87 of 87 passed; 73 of them are negative controls (68 refusals and 5 planted secrets) |
| Demonstration policy and digest pin tests | 5 of 5 passed |
| Repository scan for hosting and publishing steps | 1,683 files searched, none found |
| Live rehearsal (`rehearse.sh run`) | 38 of 38 passed: L01 to L14, U01 to U05, R01 to R13, S01, T01 to T05 |
| Restored data after a killed restore and a retry (R05) | 52 tables with 52 rows, count and content hash identical to those before the upgrade |

On this branch alone the digest pin test fails, as described under Dependencies; the other four policy tests pass.

### Review findings

"Before" is the result of the new check on the unchanged script.

| Finding | Before | Correction and check |
| --- | --- | --- |
| F1 Restore demanded for a stopped database | Reproduced live. With the restore option, the old script also began a restore although the schema was unchanged | The database alone is started to read its schema. An unchanged schema is rolled back in place and a restore is refused; an unreadable schema stops the command (R10, R11, R12) |
| F2 Secrets and backups open to other accounts | Reproduced | Access list or mode 0700 set by `init`, read back by every command, refused if wider (A01 to A10) |
| F3 Leak check missed secrets | Confirmed: the old pattern missed three of five | One search for each secret over the whole home, with a planted control for each (S03 to S08) |
| F4 Interrupted restore not repeatable | Reproduced live | Resources carry the label of their attempt and are removed on failure, on a signal, or by the next command after a kill (R05, R08, R09, R13) |
| F5 Project name shared with another stack | Reproduced live and in configuration | Everything carries the identity of its deployment home; a name used by anything else is refused (D09 to D15, L13) |
| F6 Profile checker bypasses | Reproduced: all listed weakenings accepted | Settings, mounts, secrets, entry points, variables and networks are compared with lists (P22 to P39); limits also inspected at run time, including the migrator (L03) |
| F7 Outbound check could pass wrongly | Confirmed in source | Each probe has a control that connects where a route exists (L05) |
| F8 Demonstration scan bypasses | Confirmed by tests | All listed forms are detected, each with a control. It remains a search for known forms and is described as such |
| F9 Claims without evidence | Confirmed | The hosting query is retained; the failed backup is tested (U04); image configuration, history and restore containers are searched for secrets (S01) |
| F10 Secrets in a container during a restore | Confirmed in source | M19 now passes them as files or standard input; every container of a restore is inspected (S01) |
| F11 Repeated failed upgrade lost the way back | Reproduced live | Success is recorded for each selection of a release, not for the release; records are replaced atomically (U05). The way out of a failed first deployment is documented and tested for a disposable project (T04) |

### Earlier attempts, retained

| Run | Result | Cause |
| --- | --- | --- |
| `9e23f886` | 25 of 28 | Three faults in the checks |
| `2096889e` | 28 of 28 | The revision that was reviewed |
| `3f38098b`, `a43fedd7` | Selections, 7 of 11 and 3 of 6 failed | Reproduction of the findings on the unchanged script. In the first, R12, R11 and U05 stopped early on a harness fault, so they were repeated in the second |
| `f4ff0c75` | 32 of 36 | A defect in the correction: roles were provisioned after the M19 verification instead of before it, so the restore was refused. R06, R07 and U02 failed as a consequence |
| `272259ec` | 36 of 38 | Harness fault in R05 and S01. A background sampler had ended early, and the exit trap that stopped it turned a check with every assertion met into a failure. The restored rows matched |

**Demonstration state.** A read-only query on 2026-12-25 at 05:17 UTC returned no published site, no deployment record and no environment for the repository. The output is retained as `logs/hosting-state.txt`.

### Evidence

Under `E:\HarborOps-Verification\g22`.

| Artifact | SHA-256 |
| --- | --- |
| `archive/g22-20261225b-evidence.tar.gz` (all runs) | `2a81119732993c40a1d273bb186044d45da04ae31b5b300fefd687f3e66369af` |
| `archive/g22-20261225b-manifest.sha256` (1,066 files) | `056a31b76084a4c77c63e666f63984bca91c0c9f34345dfb00238b5fd99760cf` |
| `run-20261225T153428Z-0b6391ef/results.tsv` | `78e7e8d9ee3afa9bfabaf0d93907ead80e7f44a04cd23a64329c1eabd469b9c5` |
| `archive/g22-20261225-evidence.tar.gz` (reviewed revision) | `26c914086e597226b73421ea069c69a9c1a8c8d68a2670eb2d314da94484ef74` |

### Limits

- Run on one Windows computer with Docker Desktop and cached base images. A second clean computer and a Linux host were not tried.
- The upgrade was rehearsed with a synthetic migration and a small dataset. Restore time for larger data is covered by M19, and times seen here are not measurements.
- A failed upgrade was rehearsed at the migration step, before any schema change. An upgrade interrupted during a migration follows the restore path and was exercised only in the M19 rehearsal.
- Loopback publishing depends on the Docker engine honouring the address. The check found the port unreachable on this computer's two other addresses.
- Secrets are plain files, not encrypted. Access to `secrets/` and `backups/` is restricted, but the rest of the deployment home keeps the permissions of its location, including the scripts and records that later commands use. Administrators and anyone with Docker access can read the secrets.
- Access lists were tested on Windows. The POSIX modes were tested in a Linux container with a stand-in for Docker, not in a deployment.
- An interrupted restore was tested during loading and during role provisioning, not at every step. After a kill the operator removes the `.lock` directory by hand.
- Two deployment homes that start with the same name at the same moment are not serialized; the check runs before images are built and again before volumes and containers are created.
- A rollback after a planned revocation of the TEMPORARY database privilege was not tested, because that change was not on the integrated revision. Provisioning was shown to finish before the API starts on restored data; the same order for the worker is configured but was not observed after a restore.
- The expired report cleanup was checked as a setting of the running API, not by its effect.
