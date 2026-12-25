# M22 verification plan and record

**Status:** implemented on a feature branch. **G22 is not accepted.** The rehearsal below ran on a temporary combination of unmerged branches and must be repeated on the integrated revision. No independent review has been performed.

Decision: [D-007](DECISIONS.md#d-007-hosting-account-and-budget-ceiling). Operation: [M22 runbook](M22_DEPLOYMENT_RUNBOOK.md).

## Dependencies

The profile needs the unprivileged web image and nginx 1.30.9 from the M20-04 fixes, and the backup and restore scripts under `scripts/m19` from M19. Without M20-04 the digest pin test fails, because the older web base image has no pin, and the web container cannot start. Both are intended signals.

## Assertions by work package

| Package | Assertions | Command |
| --- | --- | --- |
| M22-01 | D-007 recorded with ceiling, reviewed terms, egress and shutdown | Document review; policy file check D08 |
| M22-02 | S01 to S03, P01 to P21, E01 to E11, D01 to D07 (configuration and negative controls); L01 to L12, S01 (running system) | `scripts/m22/check-static.sh`; `scripts/m22/rehearse.sh run` |
| M22-03 | 3 policy tests and D08 | `node --test web/tests/deployment-policy.test.mjs`; `node deploy/check-demo-policy.mjs` |
| M22-04 | U01 to U03, R01 to R07, T01 to T05 | `scripts/m22/rehearse.sh run` |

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

## Executed 2026-12-25 (branch rehearsal)

Source: temporary merge `2096889e` of this branch at `7a68aa7d`, the M20-04 fixes at `ff0fd3fb` and M19 at `98e1807b` (which includes the unaccepted M14 branch). One conflict, in `scripts/prepare-m10-browser-fixtures.mjs`, was resolved by taking the M19 side; that script is not used here. The merge itself was not published.

| Check | Result |
| --- | --- |
| Configuration, secret and argument checks (`check-static.sh`) | 43 of 43 passed, 37 of them negative controls |
| Demonstration policy and digest pin tests | 5 of 5 passed (8 of 8 together with the three M20 container tests) |
| Repository scan for hosting and publishing steps | 1,550 tracked files, none found |
| Live rehearsal (`rehearse.sh run`) | 28 of 28 passed: L01 to L12, U01 to U03, R01 to R07, S01, T01 to T05 |

On this branch alone the digest pin test fails, as described under Dependencies; the other four policy tests pass.

**Earlier attempt, retained.** The first live run on `9e23f886` passed 25 of 28. L02 and L03 compared against a wrong build log and inspect format, and L11 used a data hash taken before a later sign-in check had updated a session row. All three were faults in the checks; the profile and `deploy.sh` were not changed between the two runs. Before the first run, inspection found that a rollback would have verified the older schema against the newest role declaration and failed. Each release now keeps its own recovery scripts, and the rehearsal covers this case.

**Demonstration state.** On 2026-12-25 the hosting service reported no published site, no deployment record and no environment for the repository.

### Evidence

Under `E:\HarborOps-Verification\g22`, read-only.

| Artifact | SHA-256 |
| --- | --- |
| `archive/g22-20261225-evidence.tar.gz` | `26c914086e597226b73421ea069c69a9c1a8c8d68a2670eb2d314da94484ef74` |
| `archive/g22-20261225-manifest.sha256` (303 files) | `bf329dc36b0ab52d7673aa20a9a029305160838d972928f9dfb63e516767e630` |
| `run-20261225T010530Z-2096889e/results.tsv` | `6e822814287bd2b9c3b3e501858562976575705331eb9e56191c1375ddd5cf9d` |

### Limits

- Run on one Windows computer with Docker Desktop and cached base images. A second clean computer and a Linux host were not tried.
- The upgrade was rehearsed with a synthetic migration and a small dataset. Restore time for larger data is covered by M19, and times seen here are not measurements.
- A failed upgrade was rehearsed at the migration step, before any schema change. An upgrade interrupted during a migration follows the restore path and was exercised only in the M19 rehearsal.
- Loopback publishing depends on the Docker engine honouring the address. The check found the port unreachable on this computer's two other addresses.
- Secrets are plain files protected by the permissions of the deployment home; they are not encrypted.
