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
