# M18 / G18 Gate Closure

**Date:** 2026-12-24
**Disposition:** **G18 Accepted, with the deviations below, and Integrated** into `main` by PR #58, merge commit `8b344426`. The merged `src`, `web` and `tests` are identical to the frozen revision. The feature stays disabled unless explicitly enabled. No deployment or release is authorized.

## Authority

The user accepted M18 (G18) on 2026-12-24 in chat, answering "Yes, accept M18" to the three terms below. This record relies on the program coordinator's relay of that exchange. It was not observed by the implementer, and the repository holds no signed instrument or captured transcript.

## Terms accepted

1. G18-S01-A01 stays **NOT MET** as a disclosed deviation. P01-P20 are approved under the delegated authority. The decision is unsigned and dated after the affected code.
2. The unsigned automated third review stands in place of the signed independent review. It is kept outside the repository as `E:\HarborOps-Verification\program\reviews\M18_REVIEW_R3.md`. It is not external and not signed.
3. Incidents on `notifications` and `tracking_held` cannot be resolved or closed. See [decisions](DECISIONS.md).

## Accepted source and evidence

| Item | Value |
| --- | --- |
| Frozen revision | `5500a1dc84ebe49d18e7419ccb5d4bc25be8d2d8`, tree `839d44bc8798dba63dd7bcc2820c945ef6a7627e` |
| Baseline | `72251f5310f24fb98322b7eb403a5e9e66e040ef` |
| Evidence archive SHA-256 | `2b0bc3e300e81c993b08897a8dd5fdf9d21f0f5485960eb8cdae52908f077034` |
| Verification record | [M18_G18_LOCAL_VERIFICATION_20261118.md](M18_G18_LOCAL_VERIFICATION_20261118.md) |
| Ledger | [M18_G18_ASSERTION_LEDGER_20261118.json](M18_G18_ASSERTION_LEDGER_20261118.json) |

## Assertion results, unchanged by acceptance

70 PASS, 1 NOT_MET (G18-S01-A01), 1 NOT_APPLICABLE (G18-S24-A01), and the three G18-S25 assertions, which the generator leaves pending independent review. Their dispositions are:

| Assertion | Third review | Effect of the acceptance |
| --- | --- | --- |
| G18-S25-A01 | PASS, unsigned | accepted in place of a signed reviewer's authentication |
| G18-S25-A02 | PASS, unsigned, with two low notes | accepted in place of a signed reviewer's judgement |
| G18-S25-A03 | NOT PASS: no signature and no separate external reviewer | satisfied only by the user's waiver, not by a signature |

## Conditions and open follow-ups

- The integration condition was met: `src`, `web` and `tests` at the merge commit are identical to the frozen revision.
- **N6, low, open:** the workspace keeps the selected observed status after an observation is recorded, so a later observation can repeat `degraded` or `unavailable` unnoticed. It fails safe. The selection should reset after a successful record.
- The previously recorded retained database volumes no longer exist; see the [Q3 record](M18_Q3_SNAPSHOT_DISCOVERY_20261118.md).
- After the acceptance, the planning checker, the execution graph renderer and the migration boundary test were updated to match it. The product and web source remain as verified. Those three scripts were not part of the G18 campaign.
- The records and the checker statements were moved to Integrated together.
