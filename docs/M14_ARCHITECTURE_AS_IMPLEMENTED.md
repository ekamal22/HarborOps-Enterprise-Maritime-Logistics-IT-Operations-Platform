# M14 route map: architecture as implemented

Work packages M14-01 to M14-04, requirements FR-018, FR-002, NFR-001 and NFR-007. This document describes the source. Test results are in the [verification record](M14_VERIFICATION_RECORD.md). G14 is not accepted and no independent review is claimed.

## Data

Migration `20261224120000_M14PortCoordinates` adds nullable `latitude numeric(8,6)` and `longitude numeric(9,6)` to `ports` with constraint `CK_ports_coordinates`: both null, or both present and in range. Existing ports stay unknown. No value is derived from a name, country or UN/LOCODE. The down migration takes an exclusive lock on `ports` and then refuses to run while any coordinate is recorded. The existing table grants and audit triggers of `ports` apply to the new columns.

`GeoPolicy` validates a written pair (both or neither, range, six decimal places counted on the number as sent). The port API accepts JSON numbers only.

## Read model

`RouteMapStore` reads inside one transaction after locking organization, session and user rows `FOR SHARE` in the established order, then resolves `ViewReferenceData`, `ViewVoyageData` and `ViewShipmentData`. Every query filters by organization. It returns active ports, active voyages and shipments that are not cancelled, ordered by reference code, with caps of 500, 200 and 200 and explicit truncation flags. A port referenced by a listed route is included even when archived or beyond the cap, so no listed route has a missing endpoint. Each voyage and shipment carries the status recorded in the application, which can be `Underway`, `InTransit` or `Arrived`; it is not live transport status, and the line stays a planned, schematic connection. Actual times, vessel positions and arrival estimates are not read.

## Browser

`web/src/maps` holds the view. The section is collapsed until "Show route map" is chosen, so no map request or geography download happens before that. The geography is a separately loaded chunk. Projection is equirectangular on a 360 by 180 SVG plane; a segment that would span more than half the world is split at the antimeridian. Ports without coordinates are listed, not drawn, and a route that needs one is listed as not drawn.

Controls: zoom and pan buttons, arrow, plus, minus and zero keys on the focused map, drag, and the wheel with Ctrl or Command (which is also what a trackpad pinch sends). The plain wheel scrolls the page, and on touch screens vertical swipes and pinch zoom stay with the page while a horizontal drag pans the map.

The drawing is one tab stop. Its markers and lines can be clicked or tapped but are not in the tab order; every port and route is selected by keyboard from the text lists, where each list is one tab stop and the arrow keys, Home and End move inside it. A shipment opens in the existing shipment workspace with focus on its heading.

Any load error clears previously shown data. A lost session invalidates the workspace, and so does an organization change made in the same tab. If the organization is changed in another tab, the server answers the next map request with 404: the data is cleared and an error with Retry stays until the page is reloaded. All text is provided in English and Turkish.

The production build ends by checking that `third-party-notices.txt`, with the ISC notices of `world-atlas` and `topojson-client`, is part of the bundle.

## Access

The map is offered to Manager and Analyst. These are the roles that already may see all three source record types. The server is the authority; hiding the control is presentation only.

## Limitations

- Lines join recorded ports directly. They are not sea routes and carry no distance or duration meaning.
- The list is bounded and not paginated or filterable. Truncation is reported.
- The map refreshes on request and when the page becomes visible again, not continuously.
- Coordinates are user-provided or synthetic and are not checked against any gazetteer.
- The same migration adds `latitude` and `longitude` to the port field list of the database audit capture function, so a coordinate change names the changed fields. Only names are recorded, never values. The function definition is edited in place and the migration stops if it is not the expected one; downgrade restores it.
