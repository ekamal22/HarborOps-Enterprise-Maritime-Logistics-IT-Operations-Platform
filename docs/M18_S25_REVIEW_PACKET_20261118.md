# M18 / G18 Independent Review Packet (S25)

**Prepared:** 2026-12-24
**Status:** Prepared for a separate reviewer. G18-S25-A01, A02 and A03 are **pending**. An earlier static review of `e50b71a4` required changes; it was not the S25 review and ran nothing. This packet names no reviewer, contains no signature and records no acceptance.

## 1. What the reviewer is asked to decide

| Assertion | Question | What is prepared | What remains |
| --- | --- | --- | --- |
| G18-S25-A01 | Can the frozen source, hashes, 25 scenarios, 72 technical assertions and negative and security evidence be authenticated from raw material? | Single revision, hash manifest, archive hash, raw logs, TRX, mutation logs, ledger generator | The reviewer's own authentication. Hashes recorded by the implementer are not a signature. |
| G18-S25-A02 | Are all exceptions disclosed and dispositioned without edited failures? | Section 4; failed rehearsals and the superseded campaign are retained | The reviewer's judgement |
| G18-S25-A03 | Does a reviewer separate from the builders sign a source- and evidence-bound recommendation? | Section 5 | Entirely open |

A distinct decision on G18 acceptance and on any merge is still required afterwards.

## 2. Material to authenticate

| Item | Where |
| --- | --- |
| Source | branch `feat/m18-integration-20261224`, frozen revision `2b713193d03d842caa486a59589a70094e7e3b20`, tree `3c952996fcaa10b3ae21ac619a8c9bff4064abc8`, baseline `72251f5310f24fb98322b7eb403a5e9e66e040ef` |
| Verification record | [M18_G18_LOCAL_VERIFICATION_20261118.md](M18_G18_LOCAL_VERIFICATION_20261118.md) |
| Ledger | [M18_G18_ASSERTION_LEDGER_20261118.json](M18_G18_ASSERTION_LEDGER_20261118.json), [witness map](../tests/g18/assertion-map.json) |
| Findings and dispositions | [correctness and test audit](M18_CORRECTNESS_AND_TEST_AUDIT_20261118.md) |
| Behaviour | [as implemented](M18_AS_IMPLEMENTED_20261118.md), [policy register](M18_POLICY_PROPOSAL_20261118.md), [decisions](DECISIONS.md) |
| Raw evidence | `E:\HarborOps-Verification\g18-r2\evidence\2b713193d03d842caa486a59589a70094e7e3b20\final-02` |

Hashes to reproduce: manifest `eef9da6364a27122022a8817c6c4df5e45f7b167cfd57fe54a91b6949f730d20`, ledger `0e0a867e7ff64db1236a9b0405cb8ac932a563a847094a1e3ba325245050d0e8`, archive `433a64555f512504e22e43ea45dc0ef565f2072d5c01190946e9968ac5878a28`.

## 3. Suggested independent checks

1. Verify every file against `sha256-manifest.txt`, then the three hashes.
2. Rerun `node scripts/check-m18-source.mjs` and `node scripts/reconcile-g18-assertions.mjs` against the evidence and compare the ledger.
3. Sample raw artifacts in each layer: integration TRX, one Playwright report per engine, the journey timeline, mutation logs with their failing assertion.
4. Rerun the M18 integration suite on a fresh disposable database with the documented runner.
5. Review the migration (grants, row-level security, both guards, immutability, audit taxonomy), the role provisioner, and the closure preconditions in `IncidentStore.cs`.
6. Check each disposition of findings F1 to F13 against the code.

## 4. Exceptions needing a disposition

| ID | Exception |
| --- | --- |
| X1 | `notifications` and `tracking_held` incidents cannot be resolved; FR-020 is met for them for tracking only |
| X2 | P01-P20 and the limitation rest on delegated authorization with no signed record |
| X3 | G18-S24-A01 is NOT_APPLICABLE; concur or require a snapshot |
| X4 | A privileged direct update can bypass evidence requirements |
| X5 | Downgrade retention under a non bypassing migrator is not exercised |
| X6 | No browser journey at the default rate limit |
| X7 | Best-effort secret detection |
| X8 | Notes and observations remain appendable on Closed incidents |
| X9 | G17 signature and performance obligations remain open |
| X10 | The 2026-11-18 campaigns cannot be authenticated because their raw evidence was deleted |

## 5. Decision record (to be completed by the reviewer)

| Field | Value |
| --- | --- |
| Reviewer identity and independence statement | not recorded |
| Date | not recorded |
| G18-S25-A01 | pending |
| G18-S25-A02 | pending |
| G18-S25-A03 | pending |
| Recommendation (PASS or NOT PASS) with source and evidence hashes | not recorded |
| Explicit G18 acceptance decision and authority | not recorded |
