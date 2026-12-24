# M18 / G18 Independent Review Packet (S25)

**Prepared:** 2026-12-24
**Status:** Closed by the [gate closure](M18_G18_GATE_CLOSURE_20261224.md): G18 Accepted with disclosed deviations, and Integrated by PR #58, merge commit `8b344426`. The packet was prepared for a separate reviewer; no signed review was made. Static reviews of `e50b71a4` and `2b713193` required changes; the second also gave an unsigned AI assessment against S25. Neither is a signed S25 instrument. This packet names no reviewer, contains no signature and records no acceptance.

## 1. What the reviewer is asked to decide

| Assertion | Question | What is prepared | What remains |
| --- | --- | --- | --- |
| G18-S25-A01 | Can the frozen source, hashes, 25 scenarios, 72 technical assertions (71 PASS, one NOT_MET) and negative and security evidence be authenticated from raw material? | Single revision, hash manifest, archive hash, raw logs, TRX, mutation logs, ledger generator | The reviewer's own authentication. Hashes recorded by the implementer are not a signature. |
| G18-S25-A02 | Are all exceptions disclosed and dispositioned without edited failures? | Section 4; failed rehearsals and the superseded campaign are retained | The reviewer's judgement |
| G18-S25-A03 | Does a reviewer separate from the builders sign a source- and evidence-bound recommendation? | Section 5 | Entirely open |

A distinct decision on G18 acceptance and on any merge is still required afterwards.

## 2. Material to authenticate

| Item | Where |
| --- | --- |
| Source | branch `feat/m18-integration-20261224`, frozen revision `5500a1dc84ebe49d18e7419ccb5d4bc25be8d2d8`, tree `839d44bc8798dba63dd7bcc2820c945ef6a7627e`, baseline `72251f5310f24fb98322b7eb403a5e9e66e040ef` |
| Verification record | [M18_G18_LOCAL_VERIFICATION_20261118.md](M18_G18_LOCAL_VERIFICATION_20261118.md) |
| Ledger | [M18_G18_ASSERTION_LEDGER_20261118.json](M18_G18_ASSERTION_LEDGER_20261118.json), [witness map](../tests/g18/assertion-map.json) |
| Findings and dispositions | [correctness and test audit](M18_CORRECTNESS_AND_TEST_AUDIT_20261118.md) |
| Behaviour | [as implemented](M18_AS_IMPLEMENTED_20261118.md), [policy register](M18_POLICY_PROPOSAL_20261118.md), [decisions](DECISIONS.md) |
| Raw evidence | `E:\HarborOps-Verification\g18-r2\evidence\5500a1dc84ebe49d18e7419ccb5d4bc25be8d2d8\final-04` |

Hashes to reproduce: manifest `792ebff072e32c89027be9a2d7d76040b8de2b4e39a5729c62385e076786a682`, ledger `d02e16c3dde5c32ffa5f73e10b9d704c6d51155ac59106104d6d424f5a1ca077`, archive `2b0bc3e300e81c993b08897a8dd5fdf9d21f0f5485960eb8cdae52908f077034`.

## 3. Suggested independent checks

1. Verify every file against `sha256-manifest.txt`, then the three hashes.
2. Rerun `node scripts/check-m18-source.mjs` and `node scripts/reconcile-g18-assertions.mjs` against the evidence and compare the ledger.
3. Sample raw artifacts in each layer: integration TRX, one Playwright report per engine, the journey timeline, mutation logs with their failing assertion.
4. Rerun the M18 integration suite on a fresh disposable database with the documented runner.
5. Review the migration (grants, row-level security, both guards, immutability, audit taxonomy), the role provisioner, and the closure preconditions in `IncidentStore.cs`.
6. Check each disposition of findings F1 to F13 and N1 to N5 against the code.

## 4. Exceptions needing a disposition

| ID | Exception |
| --- | --- |
| X1 | `notifications` and `tracking_held` incidents cannot be resolved; FR-020 is met for them for tracking only |
| X2 | P01-P20 and the limitation rest on delegated authorization with no signed record |
| X3 | G18-S24-A01 is NOT_APPLICABLE; concur or require a snapshot |
| X4 | A direct update by `harborops_api` or the migration role can bypass evidence requirements |
| X5 | Downgrade retention under a non bypassing migrator is not exercised |
| X6 | No browser journey at the default rate limit |
| X7 | Best-effort secret detection |
| X8 | Notes and observations remain appendable on Closed incidents |
| X9 | G17 signature and performance obligations remain open |
| X11 | G18-S01-A01 is NOT_MET: the policy decision is unsigned and dated after the code; only the gate authority can waive it |
| X12 | Retained volumes recorded on 2026-11-18 no longer exist (timing from the program coordinator's session transcript, not captured output), cause unknown, so the unchanged-volume part of G18-S24-A02 is vacuous |
| X10 | The 2026-11-18 campaigns cannot be authenticated because their raw evidence was deleted |

## 5. Decision record

| Field | Value |
| --- | --- |
| Reviewer identity and independence statement | Unsigned automated review, not external, started by the coordinator that directs the implementation |
| Date | 2026-12-24 |
| G18-S25-A01 | PASS in the unsigned review; accepted by the user in place of a signed one |
| G18-S25-A02 | PASS in the unsigned review; accepted by the user in place of a signed one |
| G18-S25-A03 | Not passed by any signature; satisfied only by the user's waiver |
| Recommendation with source and evidence hashes | Unsigned: integrate yes; G18 not passed as the plan is written; bound to `5500a1dc` and the archive hash above |
| Explicit G18 acceptance decision and authority | Accepted by the user in chat on 2026-12-24, as relayed by the program coordinator |
