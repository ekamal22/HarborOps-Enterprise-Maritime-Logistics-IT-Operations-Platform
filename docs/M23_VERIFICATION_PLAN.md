# M23 verification plan (gate G23)

Assertions for FR-012, NFR-005 and NFR-008. Layers: W web node tests (`web/tests/interface-states.test.mjs`), S browser specs with stubbed API answers against the production build (`tests/browser/m23/`), R browser specs against the real stack, D document review. S and R run in Chromium, Firefox and WebKit. S runs in English and Turkish where the table says EN, TR.

| ID | Package | Assertion | Layer |
| --- | --- | --- | --- |
| A01 | M23-01 | Fields and primary controls use the shared style names | W |
| A02 | M23-01 | The section list names every module of the role in page order; a link moves the keyboard focus to a visible module heading | S (EN, TR) |
| A03 | M23-01 | Every control reached with the Tab key has an outline of at least 2 pixels | S |
| A04 | M23-02 | With the longest accepted values, an open shipment and an open incident, the page has no horizontal overflow at 320, 375, 768 and 1280 pixels | S (EN, TR) |
| A05 | M23-02 | A KPI figure opens a list whose heading names what is counted, and an exception notification opens its shipment with focus on the exception | S, R |
| A06 | M23-02 | The observed status of one incident observation is not sent with the next | W, S (EN, TR) |
| A07 | M23-02 | A draft for one incident survives a conflict on it and is not offered for another incident | S (EN, TR) |
| A08 | M23-02 | A refresh during paging, or paging during a refresh, skips no incident | W, S |
| A09 | M23-03 | A list that is loading or failed never claims to be empty, and a failed list can be retried in place | W, S (EN, TR) |
| A10 | M23-03 | A denied module says so and shows no records | S (EN, TR), R |
| A11 | M23-03 | Losing the service shows the banner, keeps drafts and recovers without a reload | W, S (EN, TR) |
| A12 | M23-03 | An unanswered session check is not shown as signed out; an ended session returns to sign-in with the reason | S (EN, TR), R |
| A13 | M23-03 | A 5xx answer shows its `X-Correlation-ID`, and the failure causes no further request | W, S (EN, TR) |
| A14 | M23-04 | Every interface text exists in Turkish with the same placeholders, and no English interface text is left on the Turkish page | W, S (TR) |
| A15 | M23-04 | No server or browser wording without a translation is shown | W, S (EN, TR) |
| A16 | M23-04 | The existing workflows for shipments, exceptions, KPIs, map, notifications, references, assignments, organizations and incidents still pass | R |

A13 proves in the stub that the header value is shown. The combined campaign must also prove, on the real stack, that the shown value is found in the structured log of the failed request.

## Commands

```
npm --prefix web ci && npm --prefix web test
VITE_M18_ENABLED=true npm --prefix web run build
npm --prefix tests/browser ci
bash scripts/m23/run-browser.sh <evidence directory> <label>
```

## Content for the combined campaign

1. Web tests and production build with `VITE_M18_ENABLED=true`, at the frozen commit.
2. `scripts/m23/run-browser.sh` in all three engines. No test may be skipped except the English variant of the untranslated text check.
3. All of `tests/browser/specs`, `tests/browser/g18` and `tests/browser/m17` against the real stack in three engines, because the interface of every module changed.
4. One stop and restart of the database behind the running API: the interface shows the unavailable text, the retry works after the restart, the draft is still present, and the shown reference is found in the API log.
5. Source checks: planning documents, execution graph, M15 contract and G6 source coverage.

The accessibility audit is M24-04 and is not part of G23.
