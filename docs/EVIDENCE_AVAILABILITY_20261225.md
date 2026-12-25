# Availability of Raw Gate Evidence, 2026-12-25

**What this is:** a check of which raw evidence files named by the accepted gate records still exist under `E:\HarborOps-Verification`. It changes no historical verdict, result or acceptance. It is not a review, a signature or a new verification.

**Why files are missing:** the workstation's temporary folder was the root of drive E:, and automatic cleanup of temporary files deleted older files there. This is the likely cause, not a proven one. The temporary folder has since moved to `E:\Temp` and surviving evidence was set read-only.

**How to read it:** where the raw evidence is gone, the gate record is a statement only. Its counts and hashes can no longer be checked against files. A hash in a document proves nothing once the file is gone.

| Gate | Raw evidence today | Detail |
| --- | --- | --- |
| G0, G1 | **Hosted logs only** | Logs and summaries of runs 41134743879, 41143665657 and 41144356898 are saved in `E:\HarborOps-Verification\g0-g1-ci-logs-20261225`. Manifest SHA-256 `a2efc75d91cabd40aa5d9d2884ab1a2dee3f89c7ad32a0dfabc8415c4d60094a`; all 9 listed files match. The run artifacts are gone |
| G2 | **Gone** | The run log and test result files named in the [M2 record](M2_EXECUTED_VERIFICATION.md) are missing |
| G3 | **Gone** | `g3-stages.tsv` and the files named in the [M3 record](M3_EXECUTED_VERIFICATION.md) are missing |
| G4 | **Gone** | The final archive named in the [M4 record](M4_EXECUTED_VERIFICATION.md) is missing |
| G5 | **Intact** | `m5\archives\G5-final-package-3e57af490d9a.zip` matches the SHA-256 in the [G5 closure](M5_G5_GATE_CLOSURE.md). The corrected copy mentioned there is missing |
| G6 | **Gone** | The final archive named in the [G6 closure](M6_G6_GATE_CLOSURE.md) is missing |
| G7 | **Gone** | The final package and both supplements named in the [M7 record](M7_EXECUTED_VERIFICATION.md) are missing |
| G8 | **Gone** | The sealed archive named in the [M8 record](M8_EXECUTED_VERIFICATION.md) is missing; only package caches remain |
| G9 | **Gone** | Only package caches remain under the root named in the [M9 record](M9_EXECUTED_VERIFICATION.md) |
| G10 | **Gone** | Only package caches and tool binaries remain under the roots named in the [M10 record](M10_EXECUTED_VERIFICATION.md) |
| G11, G12 | **Gone** | The evidence directory is empty and the transfer archive named in the [closure results](M11_M12_LOCAL_CLOSURE_RESULTS_20261108.md) is missing |
| G13, G15 | **Hosted logs only** | Logs of runs 43122895445, 43133896612, 43178122017 and 43199664246 are saved in `E:\HarborOps-Verification\g13-ci-logs-20261224`. The run artifacts are gone |
| G16 | **Gone locally** | The combined archive named in the [combined record](M9_M16_COMBINED_VERIFICATION.md) is missing. Summary and probe files remain in Git on the branch `verify/g16-local-evidence` |
| G17 | **Partial** | See below |
| G18 | **Intact** | `g18-r2\archives\g18-final-04-5500a1dc.tar.gz` matches the SHA-256 in the [G18 closure](M18_G18_GATE_CLOSURE_20261224.md) |

G14 and G19 to G24 have no accepted evidence on `main`.

## G17

- **Survives:** `E:\HarborOps-Verification\g17-s25-review-bundle\g17-s25-independent-review-evidence-bundle-20261116.zip`, 73,728,000 bytes, SHA-256 `3c6e8214097d70374aada8bbb37959ead94056ed037cbe0256c0dd8f114eb8d9`. Despite its name it is a tar archive. A program audit on 2026-12-25 matched 807 of 807 internal hashes. It holds campaigns f6 (failed), f7, r1c, r2 and r3 and the mutation records. The mutation and P09 summaries are also in Git.
- **Gone:** the raw evidence of Campaign 01, on which the integration acceptance rests, and of campaigns c7, k4 and m4. The [acceptance decision](M17_G17_S25_ACCEPTANCE_DECISION_20261117.md) is unchanged but is now a statement only.

## What can stand in for it

The baseline campaign on `ff65a5ba866452688142715dcbae301c77ac820b` is intact: all 120 files in its manifest match. It is a regression result for the integrated product, described in the [baseline record](BASELINE_DEFECT_REPAIR_20261224.md). It does not repeat each gate's own scenarios, and it does not cover the skipped crash recovery and load cases, mutation controls, container scans or backup restore. The release campaign must cover those before it can serve as the evidence of record.
