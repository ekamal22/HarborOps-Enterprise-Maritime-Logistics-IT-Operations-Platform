import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { useI18n } from "../i18n/useI18n";
import { mergeHistory } from "./historyMerge.mjs";
import { organizationError, OrganizationRequestError, type OrganizationItem } from "../auth/organizationClient";
import {
  listIncidents, getIncident, createIncident, updateIncident, assignIncident,
  addAction, updateAction, grantIncidentRead, patchIncident, getPrefill,
  listReadGrants, revokeIncidentRead,
  type Incident, type IncidentHistory, type IncidentState, type IncidentPrefill,
  type ReadGrant, type Severity
} from "./incidentClient";
import ErrorNotice from "../ui/ErrorNotice";
import { ui } from "../ui/styles";

type Props = {
  organizationId: string;
  role: OrganizationItem["role"];
  currentUserId: string;
  onAccessInvalidated: (message: string) => void;
};
const states: Record<IncidentState, IncidentState[]> = {
  New: ["Triage"], Triage: ["Investigating"], Investigating: ["Mitigated"],
  Mitigated: ["Monitoring", "Investigating"], Monitoring: ["Investigating", "Resolved"],
  Resolved: ["Closed"], Closed: []
};
const defaultObservation = "service_degraded";
const severities: Severity[] = ["SEV-1", "SEV-2", "SEV-3", "SEV-4"];
// Only these services have a server-side recovery probe.
const recoverable = (service: string) => service === "api" || service === "database";
// Recorded prior and new values of a change, shown as stored codes.
const change = (e: { priorValue: string | null; newValue: string | null }) =>
  e.priorValue || e.newValue ? " | " + (e.priorValue ?? "-") + " → " + (e.newValue ?? "-") : "";
const inputClass = ui.input;
const buttonClass = ui.secondary;

// Maps the stable server code to catalogued text so no English server wording reaches the page.
function incidentError(cause: unknown): string {
  if (cause instanceof OrganizationRequestError) {
    switch (cause.code) {
      case "resource_not_found": return "The incident was not found";
      case "invalid_request": return "The incident request was not valid";
      case "stale_or_invalid_cursor": return "The incident list is out of date";
      case "recovery_not_verified": return "Recovery could not be verified by the service";
      case "recovery_unsupported": return "Recovery verification is not available for this service";
      case "contradictory_evidence":
        return "Later evidence reports a problem. Verify recovery again, reopening first if already resolved";
      case "conflict":
        return cause.status === 409
          ? "The incident changed or the operation conflicts with its current state"
          : organizationError(cause);
      default: break;
    }
  }
  return organizationError(cause);
}

// A failure that proves the command was not applied lets the next attempt use a new key.
// A network error, a 5xx or an unknown outcome keeps the key, so a retry of the same command
// is recognised by the server instead of being applied twice.
function definitive(cause: unknown): boolean {
  return cause instanceof OrganizationRequestError && cause.status >= 400 && cause.status < 500 &&
    cause.status !== 408 && cause.status !== 429;
}

function hasOlder(history: IncidentHistory): boolean {
  return Boolean(history.nextEventBefore || history.nextNoteBefore || history.nextEvidenceBefore);
}

export default function IncidentWorkspace({
  organizationId, role, currentUserId, onAccessInvalidated
}: Props) {
  const { t, date } = useI18n();
  const technical = role === "Support" || role === "Administrator";
  const canCreate = technical || role === "Manager";
  const canRead = technical || role === "Auditor";
  const [items,setItems] = useState<Incident[]>([]);
  const [cursor,setCursor] = useState<string | null>(null);
  const [paging,setPaging] = useState(false);
  const [selected,setSelected] = useState<IncidentHistory | null>(null);
  const [summary,setSummary] = useState<Incident | null>(null);
  const [loading,setLoading] = useState(true);
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState("");
  // Whether the queue itself failed to load, as opposed to a failed command on a loaded queue.
  const [listFailed,setListFailed] = useState(false);
  const [grantsLoaded,setGrantsLoaded] = useState(false);
  const [conflict,setConflict] = useState(false);
  const [title,setTitle] = useState("");
  const [service,setService] = useState("api");
  const [impact,setImpact] = useState("service_unavailable");
  const [reportedImpact,setReportedImpact] = useState("");
  const [newSeverity,setNewSeverity] = useState<Severity>("SEV-3");
  const [severity,setSeverity] = useState<Severity>("SEV-3");
  const [note,setNote] = useState("");
  const [reason,setReason] = useState("incident_review");
  const [rootCause,setRootCause] = useState("undetermined");
  const [assignee,setAssignee] = useState(currentUserId);
  const [actionTitle,setActionTitle] = useState("");
  const [auditorId,setAuditorId] = useState("");
  const [grants,setGrants] = useState<ReadGrant[]>([]);
  const [observation,setObservation] = useState(defaultObservation);
  const [observedStatus,setObservedStatus] = useState("unknown");
  const [prefill,setPrefill] = useState<IncidentPrefill | null>(null);
  // The box shows what is recorded, so verifying recovery never replaces it with the placeholder,
  // and a code typed for one incident never carries over to another.
  const recordedCause=summary?.rootCauseCode ?? null;
  const incidentId=summary?.id ?? null;
  const recordedImpact=summary?.impactCode ?? null;
  const recordedSeverity=summary?.severity ?? null;
  useEffect(()=>{setRootCause(recordedCause ?? "undetermined");},[incidentId,recordedCause]);
  useEffect(()=>{setReportedImpact(recordedImpact ?? "");},[incidentId,recordedImpact]);
  useEffect(()=>{setNewSeverity(recordedSeverity ?? "SEV-3");},[incidentId,recordedSeverity]);
  // Text written for one incident is never offered for another. A refresh of the same incident,
  // for example after a conflict, keeps the draft.
  useEffect(()=>{
    setNote("");setActionTitle("");setReason("incident_review");setAssignee(currentUserId);
    setObservation(defaultObservation);setObservedStatus("unknown");
  },[incidentId,currentUserId]);
  const detailHeading=useRef<HTMLHeadingElement>(null);
  // Set when the user opens an incident, so background refreshes never move the keyboard focus.
  const focusDetail=useRef(false);
  useEffect(()=>{
    if(!summary||!focusDetail.current)return;
    focusDetail.current=false;
    detailHeading.current?.focus();
  },[summary]);
  const sequence=useRef(0);
  const active=useRef(true);
  const pendingCreate=useRef<{ fingerprint: string; key: string; detectedAtUtc: string } | null>(null);
  const operationKeys=useRef(new Map<string,string>());

  const report = useCallback((cause: unknown) => {
    setError(incidentError(cause));
    if (cause instanceof OrganizationRequestError &&
      (cause.status === 401 || cause.code === "organization_access_revoked" ||
        cause.code === "organization_selection_required"))
      onAccessInvalidated(organizationError(cause));
  },[onAccessInvalidated]);

  const refresh = useCallback(async () => {
    const run=++sequence.current;
    setLoading(true);
    try {
      const result=await listIncidents(organizationId);
      if(!active.current || run!==sequence.current)return;
      setItems(result.incidents);
      setCursor(result.nextCursor);
      setListFailed(false);
      setError("");
    } catch(cause) {
      if(!active.current || run!==sequence.current)return;
      setItems([]);
      setCursor(null);
      setListFailed(true);
      report(cause);
    } finally {
      if(active.current && run===sequence.current)setLoading(false);
    }
  },[organizationId,report]);

  const refreshGrants = useCallback(async () => {
    if(role!=="Administrator")return;
    try{
      const result=await listReadGrants(organizationId);
      if(active.current){setGrants(result);setGrantsLoaded(true);}
    }catch(cause){if(active.current)report(cause);}
  },[organizationId,role,report]);

  useEffect(()=>{
    active.current=true;
    void refresh();
    void refreshGrants();
    return ()=>{active.current=false;sequence.current+=1};
  },[refresh,refreshGrants]);

  async function loadMore() {
    if(!cursor || paging || busy || loading)return;
    // A page continues the list its cursor came from. If the list was refreshed in the meantime the
    // page is dropped: appended to the new first page it would hide the rows between the two.
    const list=sequence.current;
    setPaging(true);
    try{
      const result=await listIncidents(organizationId,cursor);
      if(!active.current || list!==sequence.current)return;
      setItems(previous=>{
        const seen=new Set(previous.map(x=>x.id));
        return [...previous,...result.incidents.filter(x=>!seen.has(x.id))];
      });
      setCursor(result.nextCursor);
    }catch(cause){
      if(!active.current || list!==sequence.current)return;
      report(cause);
      // A cursor is only valid for a short time; restart the list instead of leaving a dead button.
      if(cause instanceof OrganizationRequestError && cause.code==="stale_or_invalid_cursor")
        void refresh();
    }
    finally{if(active.current)setPaging(false);}
  }

  async function open(item: Incident) {
    setBusy(true);
    setError("");
    setConflict(false);
    try {
      const result=await getIncident(organizationId,item.id,canRead);
      if(!active.current)return;
      if("events" in result){setSelected(result);setSummary(result.incident);}
      else {setSelected(null);setSummary(result);}
    }catch(cause){if(active.current)report(cause);}
    finally{if(active.current)setBusy(false);}
  }

  async function loadHistory() {
    if(!summary || !selected || !hasOlder(selected) || busy)return;
    const currentId=summary.id;
    const older={beforeSeq:selected.nextEventBefore,notesBefore:selected.nextNoteBefore,
      evidenceBefore:selected.nextEvidenceBefore};
    setBusy(true);
    try{
      const page=await getIncident(organizationId,currentId,true,older);
      if(!active.current || !("events" in page))return;
      // A list without a cursor returns its newest entries again, so merge by identifier and
      // only advance the cursors that were sent.
      setSelected(previous=>previous && previous.incident.id===currentId
        ? {...previous,
          events:mergeHistory(page.events,previous.events,e=>e.sequence),
          notes:mergeHistory(page.notes,previous.notes,n=>Date.parse(n.occurredAtUtc)),
          evidence:mergeHistory(page.evidence,previous.evidence,e=>Date.parse(e.capturedAtUtc)),
          nextEventBefore:older.beforeSeq ? page.nextEventBefore : null,
          nextNoteBefore:older.notesBefore ? page.nextNoteBefore : null,
          nextEvidenceBefore:older.evidenceBefore ? page.nextEvidenceBefore : null}
        : previous);
    }catch(cause){if(active.current)report(cause);}
    finally{if(active.current)setBusy(false);}
  }

  // Runs one command. The operation key is stable for an identical command on an identical
  // incident version, so retrying after a lost response replays instead of repeating.
  async function execute(name: string, payload: unknown,
    operation: (key:string)=>Promise<Incident>, after?: ()=>void) {
    if(!summary)return;
    const fingerprint=JSON.stringify([name,summary.id,summary.version,payload]);
    const key=operationKeys.current.get(fingerprint) ?? crypto.randomUUID();
    operationKeys.current.set(fingerprint,key);
    setBusy(true);setError("");setConflict(false);
    try{
      const result=await operation(key);
      if(!active.current)return;
      operationKeys.current.delete(fingerprint);
      after?.();
      await refresh();
      await open(result);
    }catch(cause){
      if(!active.current)return;
      if(definitive(cause))operationKeys.current.delete(fingerprint);
      report(cause);
      if(cause instanceof OrganizationRequestError && cause.status===409) {
        const changed=cause.code!=="contradictory_evidence";
        // Keep the user's draft and the visible conflict while refreshing server state.
        try {
          const latest=await getIncident(organizationId,summary.id,canRead);
          if(active.current) {
            if("events" in latest){setSelected(latest);setSummary(latest.incident);}
            else {setSelected(null);setSummary(latest);}
            setConflict(changed);
          }
        }catch { /* The conflict remains visible until the next explicit refresh. */ }
      }
    }finally{if(active.current)setBusy(false);}
  }

  async function usePrefill() {
    setBusy(true);setError("");
    try{
      const result=await getPrefill(organizationId);
      if(!active.current)return;
      setPrefill(result);
      setService(result.serviceCode);
      setTitle(current=>current.trim()?current:result.suggestedTitle);
    }catch(cause){if(active.current)report(cause);}
    finally{if(active.current)setBusy(false);}
  }

  async function create(event: FormEvent) {
    event.preventDefault();
    setBusy(true);setError("");
    try {
      const token=prefill && service===prefill.serviceCode ? prefill.prefillToken : undefined;
      const fingerprint=JSON.stringify({title,service,severity,impact,token});
      if(!pendingCreate.current || pendingCreate.current.fingerprint!==fingerprint) {
        pendingCreate.current={
          fingerprint,
          key:crypto.randomUUID(),
          detectedAtUtc:new Date().toISOString()
        };
      }
      const pending=pendingCreate.current;
      const item=await createIncident(organizationId,{
        title,serviceCode:service,severity,impactCode:impact,
        detectedAtUtc:pending.detectedAtUtc,
        ...(token ? { prefillToken: token } : {})
      },pending.key);
      if(!active.current)return;
      pendingCreate.current=null;
      setTitle("");
      setPrefill(null);
      await refresh();
      await open(item);
    }catch(cause){
      if(!active.current)return;
      // A definitive refusal proves nothing was stored, so the next attempt may use a new key.
      if(definitive(cause))pendingCreate.current=null;
      report(cause);
    }
    finally{if(active.current)setBusy(false);}
  }

  function currentVersion():number {return summary?.version ?? 0;}
  function advance(next: IncidentState) {
    if(!summary)return;
    const body={expectedVersion:currentVersion(),toState:next,reasonCode:reason};
    void execute("transition",body,key=>updateIncident(organizationId,summary.id,"transitions",body,key));
  }
  function reopen() {
    if(!summary)return;
    const body={expectedVersion:currentVersion(),toState:"Investigating",reasonCode:reason};
    void execute("reopen",body,key=>updateIncident(organizationId,summary.id,"reopen",body,key));
  }
  async function addNote(event:FormEvent) {
    event.preventDefault();
    if(!summary)return;
    const body={expectedVersion:currentVersion(),body:note};
    await execute("note",body,key=>updateIncident(organizationId,summary.id,"notes",body,key),
      ()=>setNote(""));
  }
  async function assign(event:FormEvent) {
    event.preventDefault();
    if(!summary)return;
    const body={expectedVersion:currentVersion(),assignedTo:assignee,reasonCode:"assigned_responder"};
    await execute("assign",body,key=>assignIncident(organizationId,summary.id,body,key));
  }
  async function recordAction(event:FormEvent) {
    event.preventDefault();
    if(!summary)return;
    const body={expectedVersion:currentVersion(),title:actionTitle,ownerUserId:currentUserId};
    await execute("action",body,key=>addAction(organizationId,summary.id,body,key),
      ()=>setActionTitle(""));
  }
  async function recordObservation(event:FormEvent) {
    event.preventDefault();
    if(!summary)return;
    const body={expectedVersion:currentVersion(),observationCode:observation,
      ...(observedStatus!=="unknown" ? {observedStatus} : {})};
    // The assessed status belongs to this one observation. Left selected, it would silently go into
    // the next one and count against a later recovery.
    await execute("evidence",body,key=>updateIncident(organizationId,summary.id,"evidence",body,key),
      ()=>{setObservation(defaultObservation);setObservedStatus("unknown");});
  }
  async function updateImpact(event:FormEvent) {
    event.preventDefault();
    if(!summary)return;
    const body={expectedVersion:currentVersion(),impactCode:reportedImpact,reasonCode:"updated_impact"};
    await execute("impact",body,key=>patchIncident(organizationId,summary.id,"impact",body,key));
  }
  async function updateSeverity(event:FormEvent) {
    event.preventDefault();
    if(!summary)return;
    const body={expectedVersion:currentVersion(),severity:newSeverity,reasonCode:"reviewed_severity"};
    await execute("severity",body,key=>patchIncident(organizationId,summary.id,"severity",body,key));
  }
  async function grant(event:FormEvent) {
    event.preventDefault();setBusy(true);setError("");
    try{await grantIncidentRead(organizationId,auditorId);setAuditorId("");await refreshGrants();}
    catch(cause){report(cause);}finally{setBusy(false);}
  }
  async function revoke(item: ReadGrant) {
    setBusy(true);setError("");
    try{await revokeIncidentRead(organizationId,item.userId,item.version);await refreshGrants();}
    catch(cause){report(cause);await refreshGrants();}finally{setBusy(false);}
  }

  return (
    <section className={ui.module} aria-label={t("IT incidents")}
      data-testid="incident-workspace">
      <div className={ui.bar}>
        <h4 className={ui.h4}>{t("IT incidents")}</h4>
        <button type="button" className={buttonClass} disabled={busy||loading}
          onClick={()=>void refresh()}>{t("Refresh incidents")}</button>
      </div>
      {error && <div data-testid="incident-error"><ErrorNotice message={error} busy={loading}
        onRetry={listFailed ? ()=>void refresh() : undefined}/></div>}
      {conflict && <p role="status" data-testid="incident-conflict" className={ui.warning}>
        {t("The incident changed. Review the latest state before retrying.")}</p>}
      {loading && <p className={ui.loading}>{t("Loading incidents...")}</p>}

      {canCreate && (
        <form onSubmit={e=>void create(e)} data-testid="incident-create"
          className={ui.panel+" grid gap-3 md:grid-cols-2"}>
          <h5 className={ui.h5+" md:col-span-2"}>{t("Report an incident")}</h5>
          <div className="md:col-span-2 text-sm">
            <button type="button" className={buttonClass} disabled={busy}
              onClick={()=>void usePrefill()}>{t("Use current service status")}</button>
            {prefill&&<p className="mt-2" data-testid="incident-prefill">
              {t("Current service status")}: {t(prefill.status)} | {t("Observed")} {date(prefill.observedAtUtc)}
              {!prefill.statusIsCurrent&&<span className="block text-amber-300">{t("Service status is not current")}</span>}
              <span className="block text-xs text-slate-400">{t("Nothing is created until you confirm")}</span>
            </p>}
          </div>
          <label className={ui.label}>{t("Incident title")}
            <input className={inputClass} required maxLength={160} value={title}
              onChange={e=>setTitle(e.target.value)}/></label>
          <label className={ui.label}>{t("Service code")}
            <select className={inputClass} value={service} onChange={e=>setService(e.target.value)}>
              <option value="api">{t("API service")}</option><option value="database">{t("Database service")}</option>
              <option value="notifications">{t("Notification service")}</option>
              <option value="tracking_held">{t("Held tracking service")}</option>
            </select></label>
          <label className={ui.label}>{t("Severity")}
            <select className={inputClass} value={severity}
              onChange={e=>setSeverity(e.target.value as Severity)}>
              {severities.map(s=><option key={s} value={s}>{s}</option>)}
            </select></label>
          <label className={ui.label}>{t("Impact code")}
            <input className={inputClass} required maxLength={80} pattern="[a-z0-9_-]+"
              value={impact} onChange={e=>setImpact(e.target.value)}/></label>
          <button type="submit" className={ui.primary+" md:col-span-2"} disabled={busy||!title.trim()}>
            {t("Create incident")}</button>
        </form>
      )}

      <div className="mt-4 grid gap-3 md:grid-cols-2">
        <div className="min-w-0">
          <h5 className={ui.h5}>{t("Incident queue")}</h5>
          {!loading&&!listFailed&&items.length===0&&<p className={ui.empty}>{t("No incidents found")}</p>}
          <ul className="mt-2 space-y-2" data-testid="incident-list">
            {items.map(item=><li key={item.id}>
              <button type="button" disabled={busy} aria-pressed={summary?.id===item.id}
                onClick={()=>{focusDetail.current=true;void open(item);}}
                className={ui.secondary+" w-full text-left"+(summary?.id===item.id?" border-cyan-300":"")}>
                <span className="font-semibold">{item.title}</span>
                <span className="block text-slate-400">{item.severity} | {t(item.state)} | {date(item.updatedAtUtc)}</span>
              </button></li>)}
          </ul>
          {cursor&&<button type="button" className={buttonClass+" mt-3"} disabled={busy||paging||loading}
            onClick={()=>void loadMore()}>{t("Load more incidents")}</button>}
        </div>
        <div className="min-w-0">
          {summary ? (
            <div className="min-w-0 rounded-lg border border-slate-500 p-3 sm:p-4" data-testid="incident-detail">
              <h5 ref={detailHeading} tabIndex={-1} className={ui.h5}>{summary.title}</h5>
              <p className="text-xs text-slate-400" data-testid="incident-state">{t("Incident state")}: {t(summary.state)} |
                {" "}{t("Version")}: {summary.version}</p>
              <p className="mt-2 text-sm">{t("Service code")}: {summary.serviceCode}</p>
              <p className="text-sm">{t("Severity")}: {summary.severity}</p>
              <p className="text-sm">{t("Impact code")}: {summary.impactCode}</p>
              <p className="text-sm" data-testid="incident-assignee">{t("Assigned responder")}: {summary.assignedTo
                ? summary.assignedTo===currentUserId ? t("You") : <span className="break-all">{summary.assignedTo}</span>
                : t("Not assigned")}</p>
              {canRead&&<p className="text-sm" data-testid="incident-root-cause">{t("Root cause code")}: {summary.rootCauseCode ?? t("Not recorded")}</p>}
              {(role==="Manager"||technical)&&summary.state!=="Closed"&&
                <form onSubmit={e=>void updateImpact(e)} className="mt-3">
                  <label className={ui.label}>{t("Update impact")}
                    <input className={inputClass} required maxLength={80} pattern="[a-z0-9_-]+"
                      value={reportedImpact} onChange={e=>setReportedImpact(e.target.value)}/>
                  </label>
                  <button type="submit" className={buttonClass+" mt-2"} disabled={busy}>{t("Record updated impact")}</button>
                </form>}
              {!canRead&&<p className="mt-2 text-sm text-slate-400">{t("Technical details are restricted")}</p>}
              {technical&&selected&&<div className="mt-4 space-y-4">
                {summary.state!=="Closed"&&summary.state!=="Resolved"&&<form onSubmit={e=>void updateSeverity(e)}>
                  <label className={ui.label}>{t("Reassess severity")}
                    <select className={inputClass} value={newSeverity}
                      onChange={e=>setNewSeverity(e.target.value as Severity)}>
                      {severities.map(value=><option key={value} value={value}>{value}</option>)}
                    </select>
                  </label>
                  <button type="submit" className={buttonClass+" mt-2"} disabled={busy}>{t("Record severity change")}</button>
                </form>}
                <label className={ui.label}>{t("Reason code")}
                  <input className={inputClass} value={reason} maxLength={80} pattern="[a-z0-9_-]+"
                    onChange={e=>setReason(e.target.value)}/></label>
                <div className={ui.actions}>
                  {states[selected.incident.state]
                    .filter(state=>state!=="Resolved"||recoverable(summary.serviceCode)).map(state=>
                    <button key={state} className={buttonClass} disabled={busy}
                      data-testid={"move-"+state}
                      onClick={()=>advance(state)}>{t("Move to")} {t(state)}</button>)}
                  {(summary.state==="Resolved"||summary.state==="Closed")&&
                    <button className={buttonClass} disabled={busy} data-testid="reopen"
                      onClick={reopen}>{t("Reopen incident")}</button>}
                  {recoverable(summary.serviceCode)&&<button className={buttonClass} disabled={busy}
                    onClick={()=>{const body={expectedVersion:currentVersion()};
                      void execute("m17-snapshot",body,key=>updateIncident(organizationId,summary.id,"m17-snapshot",body,key));}}
                    >{t("Capture safe service status")}</button>}
                </div>
                {!recoverable(summary.serviceCode)&&<p className="text-sm text-amber-300" data-testid="recovery-limitation">
                  {t("Recovery cannot be verified for this service, so the incident cannot be resolved")}</p>}
                {summary.state!=="Closed"&&<form onSubmit={e=>void assign(e)}>
                  <label className={ui.label}>{t("Assign responder UUID")}
                    <input className={inputClass} required value={assignee}
                      onChange={e=>setAssignee(e.target.value)}/></label>
                  <button type="submit" className={buttonClass+" mt-2"} disabled={busy}>{t("Assign")}</button>
                </form>}
                <form onSubmit={e=>void addNote(e)}>
                  <label className={ui.label}>{t("Investigation note")}
                    <textarea className={inputClass} required maxLength={4096} value={note}
                      onChange={e=>setNote(e.target.value)}/></label>
                  <p className="mt-1 text-xs text-amber-300">{t("Do not paste credentials or customer data into notes")}</p>
                  <button type="submit" className={buttonClass+" mt-2"} disabled={busy}>{t("Add note")}</button>
                </form>
                {summary.state!=="Closed"&&<form onSubmit={e=>void recordAction(e)}>
                  <label className={ui.label}>{t("Corrective action")}
                    <input className={inputClass} required maxLength={160} value={actionTitle}
                      onChange={e=>setActionTitle(e.target.value)}/></label>
                  <button type="submit" className={buttonClass+" mt-2"} disabled={busy}>{t("Record action")}</button>
                </form>}
                {summary.state!=="Resolved"&&summary.state!=="Closed"&&<div>
                  <label className={ui.label}>{t("Root cause code")}
                    <input className={inputClass} maxLength={80} pattern="[a-z0-9_-]+"
                      value={rootCause} onChange={e=>setRootCause(e.target.value)}/></label>
                  <button className={buttonClass+" mt-2 mr-2"} disabled={busy} data-testid="record-root-cause"
                    onClick={()=>{const body={expectedVersion:currentVersion(),rootCauseCode:rootCause};
                      void execute("root-cause",body,key=>updateIncident(organizationId,summary.id,"root-cause",body,key));}}
                    >{t("Record root cause")}</button>
                  {summary.state==="Monitoring"&&recoverable(summary.serviceCode)&&<button className={buttonClass+" mt-2"} disabled={busy} data-testid="verify-recovery"
                    onClick={()=>{const body={expectedVersion:currentVersion(),rootCauseCode:rootCause};
                      void execute("recovery",body,key=>updateIncident(organizationId,summary.id,"recovery",body,key));}}
                    >{t("Verify recovery")}</button>}
                </div>}
                <form onSubmit={e=>void recordObservation(e)}>
                  <label className={ui.label}>{t("Manual observation code")}
                    <input className={inputClass} value={observation} maxLength={80} pattern="[a-z0-9_-]+"
                      onChange={e=>setObservation(e.target.value)}/></label>
                  <label className={ui.label}>{t("Observed status")}
                    <select className={inputClass} value={observedStatus} data-testid="observed-status"
                      onChange={e=>setObservedStatus(e.target.value)}>
                      <option value="unknown">{t("Not assessed")}</option>
                      <option value="degraded">{t("degraded")}</option>
                      <option value="unavailable">{t("unavailable")}</option>
                    </select></label>
                  <button type="submit" className={buttonClass+" mt-2"} disabled={busy}>{t("Record observation")}</button>
                </form>
                <h6 className={ui.h6}>{t("Corrective actions")}</h6>
                {selected.actions.length===0&&<p className={ui.empty}>{t("No corrective actions recorded.")}</p>}
                {selected.actions.map(a=><div key={a.id} className="rounded bg-slate-900 p-2 text-sm">
                  {a.title} | {t(a.state)}
                  {a.state==="Proposed"&&<button className={buttonClass+" ml-2"} disabled={busy}
                    onClick={()=>{const body={expectedVersion:currentVersion(),action:a.id,version:a.version,to:"InProgress"};
                      void execute("action-progress",body,key=>updateAction(organizationId,summary.id,a,
                        "InProgress",currentVersion(),key));}}>{t("Start action")}</button>}
                  {a.state==="InProgress"&&<button className={buttonClass+" ml-2"} disabled={busy}
                    onClick={()=>{const body={expectedVersion:currentVersion(),action:a.id,version:a.version,to:"Verified"};
                      void execute("action-verify",body,key=>updateAction(organizationId,summary.id,a,
                        "Verified",currentVersion(),key));}}>{t("Verify action")}</button>}
                  {(a.state==="Proposed"||a.state==="InProgress")&&<button className={buttonClass+" ml-2"} disabled={busy}
                    onClick={()=>{const body={expectedVersion:currentVersion(),action:a.id,version:a.version,to:"Cancelled"};
                      void execute("action-cancel",body,key=>updateAction(organizationId,summary.id,a,
                        "Cancelled",currentVersion(),key));}}>{t("Cancel action")}</button>}
                </div>)}
                <h6 className={ui.h6}>{t("Investigation notes")}</h6>
                {selected.notes.length===0&&<p className={ui.empty}>{t("No investigation notes recorded.")}</p>}
                {selected.notes.map(n=><p key={n.id} className="whitespace-pre-wrap break-words rounded bg-slate-900 p-2 text-sm">
                  {n.body}<span className="block text-xs text-slate-400">{date(n.occurredAtUtc)}</span></p>)}
                <h6 className={ui.h6}>{t("Evidence")}</h6>
                {selected.evidence.length===0&&<p className={ui.empty}>{t("No evidence recorded.")}</p>}
                {selected.evidence.map(e=><p key={e.id} className="text-sm">
                  {t(e.kind)}: {e.observationCode} | {t(e.sourceStatus)} | {date(e.observedAtUtc)}
                  {e.correlationDigest&&<span className="block text-xs text-slate-400">{t("Evidence digest")}: {e.correlationDigest.slice(0,12)}</span>}
                </p>)}
                <h6 className={ui.h6}>{t("Incident history")}</h6>
                <ol className="space-y-2" data-testid="incident-history">{selected.events.map(e=>
                  <li key={e.id} className="border-l border-slate-600 pl-2 text-sm">
                    {e.sequence}. {t(e.kind)} | {e.reasonCode}{change(e)}
                    <span className="block text-xs text-slate-400">{date(e.occurredAtUtc)}</span>
                  </li>)}</ol>
                {hasOlder(selected)&&<button className={buttonClass+" mt-2"}
                  disabled={busy} onClick={()=>void loadHistory()}>{t("Load older history")}</button>}
              </div>}
              {role==="Auditor"&&selected&&<>
                <h6 className="mt-4 font-semibold">{t("Incident history")}</h6>
                <ol className="mt-2 space-y-1 text-sm">{selected.events.map(e=>
                  <li key={e.id}>{e.sequence}. {t(e.kind)}{change(e)} | {date(e.occurredAtUtc)}</li>)}</ol>
                {hasOlder(selected)&&<button className={buttonClass+" mt-2"}
                  disabled={busy} onClick={()=>void loadHistory()}>{t("Load older history")}</button>}
              </>}
            </div>
          ):<p className={ui.empty}>{t("Select an incident to view its details")}</p>}
        </div>
      </div>
      {role==="Administrator"&&<form onSubmit={e=>void grant(e)} className={ui.panel}
        data-testid="incident-grants">
        <h5 className={ui.h5}>{t("Grant Auditor incident read access")}</h5>
        <label className="mt-2 block text-sm">{t("Auditor UUID")}
          <input className={inputClass} required value={auditorId}
            onChange={e=>setAuditorId(e.target.value)}/></label>
        <button type="submit" className={buttonClass+" mt-2"} disabled={busy}>{t("Grant 24-hour access")}</button>
        <h6 className="mt-4 font-semibold">{t("Auditor read grants")}</h6>
        {grantsLoaded&&grants.length===0&&<p className={ui.empty}>{t("No Auditor read grants")}</p>}
        <ul className="mt-2 space-y-2">{grants.map(item=><li key={item.userId} className="text-sm">
          <span className="break-all">{item.userId}</span> | {item.effective?t("Active"):t("Inactive")} |
          {" "}{t("Expires")} {date(item.expiresAtUtc)}
          {item.status==="Active"&&<button type="button" className={buttonClass+" ml-2"} disabled={busy}
            onClick={()=>void revoke(item)}>{t("Revoke access")}</button>}
        </li>)}</ul>
      </form>}
    </section>
  );
}
