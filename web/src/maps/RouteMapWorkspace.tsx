import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { useI18n } from "../i18n/useI18n";
import { organizationError, OrganizationRequestError } from "../auth/organizationClient";
import { loadRouteMap, type MapPort, type MapShipment, type MapVoyage, type RouteMapData } from "./routeMapClient";
import { loadLandPath } from "./basemap";
import RovingList from "./RovingList";
import { wheelZoomFactor } from "./interaction.mjs";
import { WORLD_VIEW, fitView, groupRoutes, panView, project, segmentsPath, viewBox, zoomView,
  type Point, type Route, type View } from "./geometry.mjs";

type Selection = { kind: "port" | "route"; id: string } | null;
type State =
  | { status: "closed" } | { status: "loading" } | { status: "denied" }
  | { status: "error"; message: string }
  | { status: "ready"; data: RouteMapData };
type MapRoute = Route<MapPort, MapVoyage, MapShipment>;

const button = "rounded border border-slate-600 px-3 py-2 text-sm disabled:opacity-50";
const graticule = [30, 60, 90, 120, 150, 180, 210, 240, 270, 300, 330].map(x => "M" + x + " 0V180").join("") +
  [30, 60, 90, 120, 150].map(y => "M0 " + y + "H360").join("");

export default function RouteMapWorkspace({ organizationId, onOpenShipment, onAccessInvalidated }: {
  organizationId: string;
  onOpenShipment: (shipmentId: string) => void;
  onAccessInvalidated: (message: string) => void;
}) {
  const { t, date, number } = useI18n();
  const [state, setState] = useState<State>({ status: "closed" });
  const [land, setLand] = useState("");
  const [landFailed, setLandFailed] = useState(false);
  const [view, setView] = useState<View>({ ...WORLD_VIEW });
  const [selection, setSelection] = useState<Selection>(null);
  const [svg, setSvg] = useState<SVGSVGElement | null>(null);
  const serial = useRef(0);
  const open = state.status !== "closed";
  const drag = useRef<{ x: number; y: number; moved: boolean; active: boolean }>(
    { x: 0, y: 0, moved: false, active: false });

  const load = useCallback(async (quiet = false) => {
    const current = ++serial.current;
    if (!quiet) setState({ status: "loading" });
    loadLandPath().then(path => { setLand(path); setLandFailed(false); }, () => setLandFailed(true));
    try {
      const data = await loadRouteMap(organizationId);
      if (current !== serial.current) return;
      setState({ status: "ready", data });
      if (!quiet) {
        setSelection(null);
        setView(fitView(data.ports.map(port => project(port.position)).filter(Boolean) as Point[]));
      }
    } catch (cause) {
      if (current !== serial.current) return;
      // Fail closed: previously shown organization data is discarded on any failure.
      setSelection(null);
      if (cause instanceof OrganizationRequestError && cause.code === "access_denied") {
        setState({ status: "denied" });
        return;
      }
      setState({ status: "error", message: organizationError(cause) });
      if (cause instanceof OrganizationRequestError && (cause.status === 401 ||
          cause.code === "organization_access_revoked" || cause.code === "organization_selection_required"))
        onAccessInvalidated(organizationError(cause));
    }
  }, [organizationId, onAccessInvalidated]);

  useEffect(() => () => { serial.current += 1; }, []);

  useEffect(() => {
    if (!open) return;
    const onVisible = () => { if (document.visibilityState === "visible") void load(true); };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [open, load]);

  // React registers wheel listeners as passive, so zooming needs a direct listener.
  useEffect(() => {
    if (!svg) return;
    const onWheel = (event: WheelEvent) => {
      const factor = wheelZoomFactor(event);
      if (factor === null) return; // plain wheel input scrolls the page
      event.preventDefault();
      const box = svg.getBoundingClientRect();
      if (!box.width || !box.height) return;
      setView(old => zoomView(old, factor,
        old.x + (event.clientX - box.left) / box.width * old.width,
        old.y + (event.clientY - box.top) / box.height * old.width / 2));
    };
    svg.addEventListener("wheel", onWheel, { passive: false });
    return () => svg.removeEventListener("wheel", onWheel);
  }, [svg]);

  const data = state.status === "ready" ? state.data : null;
  const routes = useMemo<MapRoute[]>(
    () => data ? groupRoutes(data.ports, data.voyages, data.shipments) : [], [data]);
  const placed = data ? data.ports.filter(port => project(port.position)) : [];
  const unknown = data ? data.ports.filter(port => !project(port.position)) : [];
  const port = selection?.kind === "port" ? data?.ports.find(item => item.id === selection.id) : undefined;
  const route = selection?.kind === "route" ? routes.find(item => item.id === selection.id) : undefined;
  const radius = view.width * 0.007;

  const routeName = (item: MapRoute) => item.origin.referenceCode + " → " + item.destination.referenceCode;
  const coordinates = (item: MapPort) => item.position
    ? number(item.position.latitude, { maximumFractionDigits: 6 }) + " / " +
      number(item.position.longitude, { maximumFractionDigits: 6 })
    : t("Position unknown");
  const planned = (value: string | null) => value ? date(value) + " UTC" : t("Not recorded");
  const provenance = (value: string) => t(value === "Synthetic" ? "Synthetic record" : "User-provided record");

  const selectPort = (id: string) => setSelection({ kind: "port", id });
  const selectRoute = (id: string) => setSelection({ kind: "route", id });
  const activate = (action: () => void) => (event: KeyboardEvent) => {
    if (event.key !== "Enter" && event.key !== " ") return;
    event.preventDefault();
    action();
  };
  const click = (action: () => void) => () => { if (!drag.current.moved) action(); };

  const onMapKey = (event: KeyboardEvent) => {
    const step = view.width / 10;
    const actions: Record<string, () => View> = {
      ArrowLeft: () => panView(view, -step, 0), ArrowRight: () => panView(view, step, 0),
      ArrowUp: () => panView(view, 0, -step), ArrowDown: () => panView(view, 0, step),
      "+": () => zoomView(view, 0.8), "=": () => zoomView(view, 0.8),
      "-": () => zoomView(view, 1.25), "0": () => ({ ...WORLD_VIEW })
    };
    const action = actions[event.key];
    if (!action || event.ctrlKey || event.metaKey || event.altKey) return;
    event.preventDefault();
    setView(action());
  };

  const onPointerDown = (event: PointerEvent) => {
    drag.current = { x: event.clientX, y: event.clientY, moved: false, active: event.button === 0 };
  };
  const onPointerMove = (event: PointerEvent<SVGSVGElement>) => {
    const current = drag.current;
    if (!current.active || !svg) return;
    if (event.buttons === 0) { current.active = false; return; }
    const dx = event.clientX - current.x, dy = event.clientY - current.y;
    if (!current.moved) {
      if (Math.hypot(dx, dy) < 4) return;
      current.moved = true;
      // Capture only once dragging starts, so that a plain click still reaches its marker.
      svg.setPointerCapture(event.pointerId);
    }
    const width = svg.getBoundingClientRect().width;
    if (!width) return;
    current.x = event.clientX;
    current.y = event.clientY;
    setView(old => panView(old, -dx * old.width / width, -dy * old.width / width));
  };
  const onPointerEnd = () => { drag.current.active = false; };

  if (state.status === "closed")
    return (
      <section className="mt-6 border-t border-slate-700 pt-5" aria-labelledby="route-map-heading">
        <h4 id="route-map-heading" className="font-semibold">{t("Planned route map")}</h4>
        <button type="button" className={button + " mt-3"} onClick={() => void load()}>{t("Show route map")}</button>
      </section>
    );

  return (
    <section className="mt-6 border-t border-slate-700 pt-5" aria-labelledby="route-map-heading">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h4 id="route-map-heading" className="font-semibold">{t("Planned route map")}</h4>
        <div className="flex flex-wrap gap-2">
          <button type="button" className={button} disabled={state.status === "loading"}
            onClick={() => void load()}>{t("Refresh map")}</button>
          <button type="button" className={button} onClick={() => {
            serial.current += 1; setSelection(null); setState({ status: "closed" });
          }}>{t("Hide route map")}</button>
        </div>
      </div>
      <p className="mt-3 rounded border border-amber-700 p-3 text-sm text-amber-200" data-testid="map-notice">
        {t("Schematic, simulated view. Lines connect recorded origin and destination ports and are not navigational routes. Voyage and shipment statuses are the values recorded in this application, not live transport status. No vessel positions or arrival estimates are shown. Cancelled and archived voyages and shipments are not drawn.")}
      </p>

      {state.status === "loading" && <p role="status" className="mt-3 text-sm text-slate-400">{t("Loading route map...")}</p>}
      {state.status === "denied" && <p role="alert" className="mt-3 text-sm text-rose-300">{t("Your role does not allow viewing the route map.")}</p>}
      {state.status === "error" && <div role="alert" className="mt-3 text-sm text-rose-300">
        <p>{t("The route map could not be loaded.")} {t(state.message)}</p>
        <button type="button" className={button + " mt-2"} onClick={() => void load()}>{t("Retry")}</button>
      </div>}

      {data && <>
        {data.ports.length === 0 && <p className="mt-3 text-sm text-slate-400">{t("No ports are recorded for this organization.")}</p>}
        {data.ports.length > 0 && placed.length === 0 &&
          <p className="mt-3 text-sm text-slate-400">{t("No port has recorded coordinates, so nothing can be placed on the map.")}</p>}
        {(data.truncated.ports || data.truncated.voyages || data.truncated.shipments) &&
          <p role="status" className="mt-3 text-sm text-amber-300">{t("The map shows only part of the records because a display limit was reached.")}</p>}
        {landFailed && <p role="status" className="mt-3 text-sm text-amber-300">{t("Background geography could not be loaded. Recorded ports and routes remain available.")}</p>}

        <div className="mt-3 flex flex-wrap gap-2" role="group" aria-label={t("Map controls")}>
          <button type="button" className={button} onClick={() => setView(old => zoomView(old, 0.8))}>{t("Zoom in")}</button>
          <button type="button" className={button} onClick={() => setView(old => zoomView(old, 1.25))}>{t("Zoom out")}</button>
          <button type="button" className={button} onClick={() => setView({ ...WORLD_VIEW })}>{t("Show whole world")}</button>
          {(["Pan west", "Pan east", "Pan north", "Pan south"] as const).map((label, index) =>
            <button key={label} type="button" className={button} onClick={() => setView(old => panView(old,
              [-1, 1, 0, 0][index] * old.width / 5, [0, 0, -1, 1][index] * old.width / 10))}>{t(label)}</button>)}
        </div>
        <p id="route-map-help" className="mt-2 text-xs text-slate-400">{t("Drag to pan; hold Ctrl (Command on a Mac) and use the mouse wheel to zoom. With the map focused: arrow keys pan, plus and minus zoom, zero shows the whole world. Select ports and routes in the lists below, where the arrow keys move between entries.")}</p>

        <svg ref={setSvg} viewBox={viewBox(view)} tabIndex={0} role="group"
          aria-label={t("Schematic map of recorded ports and planned routes")} aria-describedby="route-map-help"
          data-testid="route-map" data-land={land ? "loaded" : landFailed ? "failed" : "loading"}
          className="mt-2 block w-full cursor-grab touch-pan-y touch-pinch-zoom select-none rounded border border-slate-700 bg-slate-950 focus-visible:outline focus-visible:outline-2 focus-visible:outline-cyan-300"
          onKeyDown={onMapKey} onPointerDown={onPointerDown} onPointerMove={onPointerMove}
          onPointerUp={onPointerEnd} onPointerCancel={onPointerEnd}>
          <path d={graticule} fill="none" className="stroke-slate-800" strokeWidth={1} vectorEffect="non-scaling-stroke" aria-hidden="true" />
          {land && <path d={land} className="fill-slate-700 stroke-slate-500" fillRule="evenodd" strokeWidth={0.5}
            vectorEffect="non-scaling-stroke" aria-hidden="true" data-testid="map-land" />}
          {routes.filter(item => item.segments).map(item => {
            const chosen = selection?.kind === "route" && selection.id === item.id;
            const path = segmentsPath(item.segments!);
            return <g key={item.id} role="button" tabIndex={-1} aria-pressed={chosen}
              aria-label={t("Planned route {route}", { route: routeName(item) })} data-route={routeName(item)}
              className="cursor-pointer focus-visible:outline focus-visible:outline-2 focus-visible:outline-amber-300"
              onClick={click(() => selectRoute(item.id))} onKeyDown={activate(() => selectRoute(item.id))}>
              <path d={path} fill="none" stroke="transparent" strokeWidth={12} vectorEffect="non-scaling-stroke" pointerEvents="stroke" />
              <path d={path} fill="none" strokeWidth={chosen ? 3.5 : 1.75} strokeDasharray="6 4"
                vectorEffect="non-scaling-stroke" className={chosen ? "stroke-amber-300" : "stroke-cyan-300"} />
            </g>;
          })}
          {placed.map(item => {
            const point = project(item.position)!;
            const chosen = selection?.kind === "port" && selection.id === item.id;
            return <g key={item.id} role="button" tabIndex={-1} aria-pressed={chosen}
              aria-label={t("Port {code} {name}", { code: item.referenceCode, name: item.name })}
              data-port={item.referenceCode} data-x={point.x} data-y={point.y}
              className="cursor-pointer focus-visible:outline focus-visible:outline-2 focus-visible:outline-amber-300"
              onClick={click(() => selectPort(item.id))} onKeyDown={activate(() => selectPort(item.id))}>
              <circle cx={point.x} cy={point.y} r={radius * 2} fill="transparent" />
              <circle cx={point.x} cy={point.y} r={chosen ? radius * 1.5 : radius}
                className={chosen ? "fill-amber-300 stroke-slate-950" : "fill-cyan-300 stroke-slate-950"}
                strokeWidth={1} vectorEffect="non-scaling-stroke" />
              <title>{item.referenceCode + " " + item.name}</title>
            </g>;
          })}
        </svg>
        <p className="mt-1 text-xs text-slate-400" data-testid="map-attribution">
          {t("Geography: Natural Earth (public domain), distributed with the world-atlas package.")}
        </p>

        <div className="mt-4 grid gap-4 md:grid-cols-2">
          <div>
            <h5 className="text-sm font-semibold">{t("Planned routes")}</h5>
            {routes.length === 0 && <p className="mt-2 text-xs text-slate-400">{t("No planned voyages or shipments are recorded.")}</p>}
            <RovingList className="mt-2 space-y-2" label={t("Planned routes")}>
              {routes.map(item => <li key={item.id}>
                <button type="button" className={button + " w-full text-left"}
                  aria-pressed={selection?.kind === "route" && selection.id === item.id}
                  onClick={() => selectRoute(item.id)}>
                  {routeName(item)} · {t("Voyages: {count}", { count: number(item.voyages.length) })} · {t("Shipments: {count}", { count: number(item.shipments.length) })}
                  {!item.segments && <span className="block text-xs text-amber-300">{t("Not drawn: a port position is unknown")}</span>}
                </button>
              </li>)}
            </RovingList>
          </div>
          <div>
            <h5 className="text-sm font-semibold">{t("Ports on the map")}</h5>
            <RovingList className="mt-2 flex flex-wrap gap-2" label={t("Ports on the map")}>
              {placed.map(item => <li key={item.id}>
                <button type="button" className={button} aria-pressed={selection?.kind === "port" && selection.id === item.id}
                  onClick={() => { selectPort(item.id); setView(fitView([project(item.position)!])); }}>
                  {item.referenceCode} {item.name}
                </button>
              </li>)}
            </RovingList>
            {unknown.length > 0 && <>
              <h5 className="mt-4 text-sm font-semibold">{t("Ports with unknown position")}</h5>
              <RovingList className="mt-2 flex flex-wrap gap-2" label={t("Ports with unknown position")}>
                {unknown.map(item => <li key={item.id}>
                  <button type="button" className={button} aria-pressed={selection?.kind === "port" && selection.id === item.id}
                    onClick={() => selectPort(item.id)}>{item.referenceCode} {item.name}</button>
                </li>)}
              </RovingList>
            </>}
          </div>
        </div>

        <div aria-live="polite">
          {port && <div className="mt-4 rounded border border-slate-600 p-4 text-sm" data-testid="map-detail">
            <h5 className="font-semibold">{port.referenceCode} {port.name}</h5>
            <p>{t("Country code")}: {port.countryCode} · UN/LOCODE: {port.unLocode ?? t("Not recorded")}</p>
            <p>{t("Latitude / longitude")}: {coordinates(port)}</p>
            <p>{t(port.status)} · {provenance(port.sourceKind)}</p>
            <RovingList className="mt-2 flex flex-wrap gap-2">
              {routes.filter(item => item.origin.id === port.id || item.destination.id === port.id).map(item =>
                <li key={item.id}><button type="button" className={button} onClick={() => selectRoute(item.id)}>
                  {t("Open route {route}", { route: routeName(item) })}</button></li>)}
            </RovingList>
          </div>}
          {route && <div className="mt-4 rounded border border-slate-600 p-4 text-sm" data-testid="map-detail">
            <h5 className="font-semibold">{t("Planned route {route}", { route: routeName(route) })}</h5>
            <p>{route.origin.name} ({coordinates(route.origin)}) → {route.destination.name} ({coordinates(route.destination)})</p>
            <p className="text-amber-200">{t("The line is a planned, schematic and simulated connection. Statuses below are recorded values, not part of the plan and not live.")}</p>
            {route.voyages.length > 0 && <>
              <h6 className="mt-3 font-medium">{t("Voyages on this route")}</h6>
              <ul className="mt-1 space-y-2">{route.voyages.map(item => <li key={item.id}>
                <strong>{item.referenceCode}</strong> · {t("Recorded status")}: {t(item.voyageStatus)} · {provenance(item.sourceKind)}
                <span className="block text-xs text-slate-400">{t("Planned departure")}: {planned(item.plannedDepartureAtUtc)} · {t("Planned arrival")}: {planned(item.plannedArrivalAtUtc)}</span>
              </li>)}</ul>
            </>}
            {route.shipments.length > 0 && <>
              <h6 className="mt-3 font-medium">{t("Shipments on this route")}</h6>
              <RovingList className="mt-1 space-y-2">{route.shipments.map(item => <li key={item.id}>
                <strong>{item.referenceCode}</strong> {item.displayName ?? ""} · {t("Recorded status")}: {t(item.workflowStatus)} · {provenance(item.sourceKind)}
                <span className="block text-xs text-slate-400">{t("Planned departure")}: {planned(item.plannedDepartureAtUtc)} · {t("Planned arrival")}: {planned(item.plannedArrivalAtUtc)}</span>
                <button type="button" className={button + " mt-1"} onClick={() => onOpenShipment(item.id)}>
                  {t("Open shipment {reference}", { reference: item.referenceCode })}</button>
              </li>)}</RovingList>
            </>}
          </div>}
        </div>
      </>}
    </section>
  );
}
