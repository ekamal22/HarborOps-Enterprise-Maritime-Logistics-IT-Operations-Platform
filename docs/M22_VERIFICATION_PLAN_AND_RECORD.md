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
