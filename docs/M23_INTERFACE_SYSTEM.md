# M23 interface system

This is the visual system, the navigation convention and the functional interaction specification of the HarborOps web interface (M23-01). It applies to every module. The names below are defined once in `web/src/ui/styles.ts`; `web/tests/interface-states.test.mjs` checks that fields and primary controls use them.

## Page structure

| Level | Element | Style name | Use |
|---|---|---|---|
| Card | `h2` | `ui.card`, `ui.h2` | System baseline, Secure access, Account, Organization workspace |
| Organization | `h3` | `ui.h3` | Name of the open organization |
| Module | `h4` | `ui.module`, `ui.h4` | One operational module, one `section` |
| Detail or form | `h5` | `ui.detail`, `ui.panel`, `ui.h5` | An opened record or a form inside a module |
| Part of a detail | `h6` | `ui.h6` | History, notes, assignments |

Every module starts with a bar that holds the module heading on the left and its refresh action on the right. Filters follow, then messages, then the list, then the opened detail.

Modules appear in this order and only for the roles that may use them: Reference data, Voyages and containers, Planned route map, Shipment notifications, Shipments, Operational KPIs, IT incidents, KPI read-only Auditor grants, Organization and memberships. Hiding a module is a convenience. The API decides access.

## Controls

| Control | Style name | Rule |
|---|---|---|
| Main action of a form or module | `ui.primary` | At most one per form |
| Any other action | `ui.secondary` | Border only |
| Removes access or disables an account | `ui.danger` | Asks for confirmation or a password first. Archiving can be reverted, so it is `ui.secondary` with a confirmation |
| View switch | `ui.tab` with `ui.tabOn` or `ui.tabOff` | The selected view also has `aria-pressed` |
| Field | `ui.input` inside `ui.label` or `ui.filter` | The visible label is the accessible name |

A disabled control is dimmed and shows the blocked cursor. The focus indicator is one global rule in `web/src/styles.css`: a 2 pixel cyan outline with a 2 pixel offset. A component does not define its own; only the shapes inside the route map use amber, because cyan is a map colour.

Colours: slate surfaces, cyan for the main action and success, amber for warnings and stale values, rose for failures and destructive actions. A colour never carries a state alone; the state is always written as text.

Nothing may widen the page. Codes and names can be 150 characters long without a space, so text wraps anywhere inside `main`, containers use `min-w-0`, and fields never exceed their container. The supported minimum width is 320 pixels.

## Navigation

- The section list under the open organization links to every module that the role has. All modules stay mounted, so following a link never discards a draft.
- A link moves the view and the keyboard focus to the module heading. Each module has a link back to the section list.
- Opening a record moves the focus to the heading of its detail: from a shipment drill on the map, from a KPI figure, and from the incident queue. An exception notification moves it to the exception inside the opened shipment. A background refresh never moves the focus.
- Changing the organization closes everything that belongs to the previous one. An edit of the organization profile or a membership does not.
- Leaving a changed shipment form asks before the draft is discarded.

## States

Every list and detail has all of these states. The wording comes from one place, `web/src/lib/requestErrors.mjs`.

| State | What is shown | What the user can do |
|---|---|---|
| Loading | A sentence that names what is loading | Wait; filters stay usable |
| Empty | A sentence that names the filter or scope. Only after a successful answer | Change the filter or create a record |
| Failed read (502, 503, 504, other 5xx) | The reason, and never the empty text. Rows of a failed list are removed | Retry in place |
| Denied (403) | That the account does not have access. No records | Refresh access |
| Organization access lost | The workspace closes and the reason is shown | Refresh access |
| Session ended (401) | Sign-in with "Your session has expired" | Sign in again |
| Conflict (409) | That the record changed. The draft stays for the same record | Review the current version and retry |
| Rate or capacity limit (429) | The specific limit if the server names it, otherwise that there were too many requests | Try later; nothing is repeated automatically |
| Service unreachable | A banner below the header, and the failed action reports it in place | Check connection; drafts and the last loaded values stay |
| Session check unanswered | That the check failed, not that the user is signed out | Retry |

Rules behind the table:

1. An empty result is a statement about data. It is never shown for a list that failed to load or is still loading.
2. A failure before any answer arrived says nothing about access. It never closes the workspace. A 401 or 403 always does what the table says.
3. A server message is shown only if it has an entry in both languages. Otherwise the text is derived from the error code or the status. Browser wording such as "Failed to fetch" is never shown.
4. No request is repeated in the background because of an error, so quotas are not affected. The connection check calls the public baseline endpoint, and only on request or when the browser reports that it is online again. When the service answers again, the open organization is checked once.
5. The route map discards what it showed on any failure, because it is a schematic of records that may have changed.
6. For every 5xx answer the interface shows the value of `X-Correlation-ID` until it is dismissed. The structured log of the request has the same value (NFR-005).
7. A draft belongs to one record. Text, codes and an observed status entered for one incident are cleared when another is opened. The observed status is also cleared after each recorded observation, because a remaining "degraded" would count against a later recovery.
8. A further page of a list belongs to the list its cursor came from. If the list was refreshed in the meantime, the page is dropped, because the rows between the two would be missing without notice.

## Languages

English and Turkish are both complete. Interface text is translated. Stored names, reference codes, service codes, impact and reason codes, identifiers, API values and audit content are shown as recorded. Known enumerations such as a workflow status are shown with a translated label, and the submitted value stays the original. Dates follow the language of the interface and name their time zone.

## Functional interaction specification

| Workflow | Start | Expected path | End state |
|---|---|---|---|
| Find a shipment | Shipments | Filter, open with View shipment | Detail heading has the focus, history and exceptions load separately |
| Create a shipment | Shipments | Create shipment, choose two ports, save | Row in the list. If the code is taken, the form stays with a reason |
| Handle an exception | Notifications or Shipments | Open shipment exception, acknowledge or resolve with a reason | State and history updated. A conflict asks for a refresh |
| Read a KPI | Operational KPIs | Apply filters, open a figure | Members of that figure. The heading says whether they are shipments, exceptions or counted records |
| Follow a planned route | Planned route map | Choose a route by pointer or list, open a shipment | Same detail as from the shipment list |
| Handle an incident | IT incidents | Report, open from the queue, assign, record observations, mitigate, verify recovery, resolve, close | State and version updated after every step |
| Give an Auditor access | KPI read-only Auditor grants, IT incidents | Choose the account, grant, revoke | Grant list updated |
| Recover from an outage | Any module | Banner appears, Check connection | Banner disappears, drafts still present |

The dedicated accessibility audit is M24-04. The width, keyboard and focus checks of M23 are functional checks and make no claim of conformity.
