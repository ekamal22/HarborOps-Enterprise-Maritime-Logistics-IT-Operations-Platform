# Local Startup Verification, 2026-12-25

The startup steps in the [README](../README.md) were run from a clean clone of `16af359043ce1a6b27a8fb09d8aa6da979026386` in the isolated Compose project `ho-relrec`. This is a local technical check. It accepts no gate and is not an independent review.

| Step | Result |
| --- | --- |
| Compose without `.env`, and with the empty template | refused, as intended |
| `node scripts/generate-local-env.mjs` | created `.env`, untracked; a second run changed nothing |
| Default stack | 10 of 10 checks passed: health, web page, migrator exit 0, no worker, account and organization commands, sign-in, incident route 404, no incident workspace in the web bundle, both proof keys provisioned |
| With `compose.m18.incidents.override.yaml` | 8 of 8 passed: incident route 200, workspace in the web bundle |
| Default stack again | 8 of 8 passed: incident route 404, no workspace |

**Limits:** one extra Compose file renamed the database image so the run could not touch a shared image name. The account password was piped to the account command instead of typed. The workspace was detected in the served bundle, not opened in a browser. Only synthetic data was used.

**Evidence:** `E:\HarborOps-Verification\relrec\startup\relrec-startup-16af3590.tar.gz`, SHA-256 `f8c108d32be2802c83deb30aa3ed81887383969a00a2fc95579950e2251612ed`.

## Last full script suite run

On `2a09a33efc2c72493de4a799ce2a30f781f7003c`, `node --test scripts/*.test.mjs` did **not** pass: 563 tests, 561 passed, 2 failed, 0 skipped. The planning, graph and M18 source checks passed in the same run. No later full run was made on this branch; only this record was added afterwards.

Both failures are in `scripts/g17-docker-ownership.test.mjs`, which this branch does not change:

- "a running stack from a failed or interrupted campaign needs -StopRunning, and without it nothing is touched": inspecting a network failed.
- "a held address range is reported with its holder, and is free again once its network is gone": the address check returned no output.

Another session ran the same tests on the same Docker engine at that time, and its networks were being removed during the second case. That is a likely cause, but it is unconfirmed. An earlier run on `49be22c37ff72dbfb297d14fb9589b1fc30b9e3b` passed 538 of 538. The combined campaign must run the full suite on the integrated source, with no other session running these tests.

**Evidence:** `E:\HarborOps-Verification\relrec\evidence\relrec-final-checks.tar.gz`, SHA-256 `72de942ca379798be8d21b6b5f1e213d6df723330de9982904d198308954fc1a`.
