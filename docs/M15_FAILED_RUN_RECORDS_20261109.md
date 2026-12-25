# M15 Hosted Runs Missing From the Executed Record

**Added:** 2026-12-25. **Source:** `docs/M15_EXECUTED_VERIFICATION_20261109.md` at commit `bbf4ba38c9742f4e78b9d184d5b60e8aabf6a04c` ([PR #37](https://github.com/ekamal22/HarborOps-Enterprise-Maritime-Logistics-IT-Operations-Platform/pull/37), not merged).

The [accepted M15 executed record](M15_EXECUTED_VERIFICATION_20261109.md) lists the hosted runs of 2026-11-09 but omits these three. That record is unchanged; this page completes its history. All three runs failed. Their source revisions and job results were compared with the hosted run summaries on 2026-12-25 and agree. The accepted G15 result rests on the later run 43178122017 and is not affected.

| Run | Source SHA | Observed result | Cause and evidence boundary |
| --- | --- | --- | --- |
| [42539491364](https://github.com/ekamal22/HarborOps-Enterprise-Maritime-Logistics-IT-Operations-Platform/actions/runs/42539491364) | `1cad2e8128cc1799fdb229e20551cd3cb49db6c3` | FAIL compiling tests; database and browser jobs skipped | xUnit2020 rejected `Assert.True(false,...)` in a helper; replaced by `Assert.Fail(...)` |
| [42539950914](https://github.com/ekamal22/HarborOps-Enterprise-Maritime-Logistics-IT-Operations-Platform/actions/runs/42539950914) | `51920dcb25cbe02109683852d4dc217dbf104c71` | Source PASS, PostgreSQL PASS, browser FAIL after 2 of 6 Chromium tests; Firefox and WebKit not reached | The sign-in rate limit was exhausted by fixture preparation and per-test sign-ins |
| [42545005498](https://github.com/ekamal22/HarborOps-Enterprise-Maritime-Logistics-IT-Operations-Platform/actions/runs/42545005498) | `27d5d4ae81162bd3607cd35e5d3ec25425f61090` | Source PASS, targeted PostgreSQL PASS, Chromium 7/7, Firefox 7/7, WebKit 6/7 with one FAIL | The live WebKit notice was not in the rendered first page within 10 seconds. No HTTP status trace was kept, so the cause is **not confirmed**; see F03 in the [correctness audit](M15_CORRECTNESS_AUDIT_20261109.md) |
