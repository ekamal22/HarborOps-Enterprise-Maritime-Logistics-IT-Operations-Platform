import { useI18n } from "../i18n/useI18n";
import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import ReferenceDataWorkspace from "../references/ReferenceDataWorkspace";
import MaritimeWorkspace from "../maritime/MaritimeWorkspace";
import RouteMapWorkspace from "../maps/RouteMapWorkspace";
import ShipmentWorkspace from "../shipments/ShipmentWorkspace";
import NotificationCenter, { type NotificationTarget } from "../notifications/NotificationCenter";
import OperationalDashboard from "../analytics/OperationalDashboard";
import KpiGrantPanel from "../analytics/KpiGrantPanel";
import IncidentWorkspace from "../incidents/IncidentWorkspace";
import SectionNavigation from "../ui/SectionNavigation";
import WorkspaceSection from "../ui/WorkspaceSection";
import { ui } from "../ui/styles";
import { connectionState, subscribeConnection } from "../lib/connection.mjs";
import { SESSION_EXPIRED_TEXT } from "../lib/requestErrors.mjs";
import {
  accessLost, getJson, isTransient, mutate, organizationError,
  type Membership, type OrganizationItem, type OrganizationProfile
} from "./organizationClient";

const roles: OrganizationItem["role"][] = ["Analyst", "Manager", "Support", "Administrator", "Auditor"];
type SessionSelection = { selected: OrganizationItem | null };
type MembershipList = { memberships: Membership[]; nextAfter: string | null };

function MembershipRow({ member, currentUserId, locked, onUpdate, onRemove }: {
  member: Membership; currentUserId: string; locked: boolean;
  onUpdate: (member: Membership, role: OrganizationItem["role"], status: Membership["status"]) => Promise<void>;
  onRemove: (member: Membership) => Promise<void>;
}) {
  const { t } = useI18n();
  const [role, setRole] = useState(member.role);
  const [status, setStatus] = useState(member.status);
  useEffect(() => { setRole(member.role); setStatus(member.status); }, [member.role, member.status, member.version]);
  const own = member.userId === currentUserId;
  return (
    <li className={ui.row}>
      <div className="font-medium">{member.displayName} <span className="text-slate-400">{member.email}</span></div>
      <p className="mt-1 break-all text-xs text-slate-400">{member.userId}</p>
      <div className={ui.actions + " mt-3"}>
        <select aria-label={t("Role for ") + member.displayName} value={role} disabled={locked || own}
          onChange={event => setRole(event.target.value as OrganizationItem["role"])}
          className={ui.input + " sm:w-auto"}>
          {roles.map(option => <option key={option} value={option}>{t(option)}</option>)}
        </select>
        <select aria-label={t("Membership state for ") + member.displayName} value={status}
          disabled={locked || own} onChange={event => setStatus(event.target.value as Membership["status"])}
          className={ui.input + " sm:w-auto"}>
          {["Active", "Suspended", "Removed"].map(option =>
            <option key={option} value={option}>{t(option)}</option>)}
        </select>
        <button type="button" disabled={locked || own || (role === member.role && status === member.status)}
          onClick={() => void onUpdate(member, role, status)}
          className={ui.secondary}>{t("Save membership")}</button>
        <button type="button" disabled={locked || own || member.status === "Removed"} onClick={() => void onRemove(member)}
          className={ui.danger}>{t("Remove")}</button>
      </div>
      {own && <p className="mt-2 text-xs text-slate-400">{t("Your own membership cannot be edited here.")}</p>}
    </li>
  );
}

export default function OrganizationWorkspace({ currentUserId, onSessionEnded }: {
  currentUserId: string; onSessionEnded: () => void;
}) {
  const { t } = useI18n();
  const [organizations, setOrganizations] = useState<OrganizationItem[]>([]);
  // An empty list is only stated as a fact after the service has returned one.
  const [listed, setListed] = useState(false);
  const [selection, setSelection] = useState<OrganizationItem | null>(null);
  const [notificationTarget, setNotificationTarget] = useState<NotificationTarget | null>(null);
  const [profile, setProfile] = useState<OrganizationProfile | null>(null);
  const [members, setMembers] = useState<Membership[]>([]);
  const [nextAfter, setNextAfter] = useState<string | null>(null);
  const [profileName, setProfileName] = useState("");
  const [newUserId, setNewUserId] = useState("");
  const [newRole, setNewRole] = useState<OrganizationItem["role"]>("Analyst");
  const [error, setError] = useState("");
  const [saved, setSaved] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const sequence = useRef(0);
  const reloads = useRef(0);
  const selectionRef = useRef<OrganizationItem | null>(null);
  const mapOpens = useRef(0);
  const profileRef = useRef<OrganizationProfile | null>(null);
  const profileNameRef = useRef("");
  selectionRef.current = selection;
  profileRef.current = profile;
  profileNameRef.current = profileName;

  const clearProtected = useCallback(() => {
    setProfile(null); setMembers([]); setNextAfter(null); setSelection(null);
    setNotificationTarget(null);
    setProfileName(""); setSaved("");
  }, []);

  const fail = useCallback((cause: unknown) => {
    const message = organizationError(cause);
    if (message === SESSION_EXPIRED_TEXT) onSessionEnded();
    else setError(message);
  }, [onSessionEnded]);

  // A quiet refresh (tab becomes visible again) revalidates access without unmounting the open
  // workspaces, so unsaved work survives. It still fails closed: if the selected organization or
  // role is gone or changed, or access is rejected, protected state is cleared exactly as before.
  // Only a service that cannot be reached or is temporarily unavailable leaves the view in place.
  const refresh = useCallback(async (notice = "", quiet = false) => {
    const serial = ++sequence.current;
    reloads.current += 1;
    const transient = (cause: unknown) => quiet && isTransient(cause);
    if (!quiet) {
      setLoading(true);
      setError(notice);
      clearProtected();
    }
    try {
      const list = await getJson<{ organizations: OrganizationItem[] }>("/api/v1/me/organizations");
      if (serial !== sequence.current) return;
      setOrganizations(list.organizations);
      setListed(true);
      let context: SessionSelection;
      try {
        context = await getJson<SessionSelection>("/api/v1/me/organization-context");
      } catch (cause) {
        if (serial === sequence.current) {
          if (quiet && !transient(cause)) clearProtected();
          fail(cause);
        }
        return;
      }
      if (serial !== sequence.current) return;
      const selected = context.selected &&
        list.organizations.find(item => item.id === context.selected?.id);
      if (!selected) { if (quiet) clearProtected(); return; }
      const org = await getJson<OrganizationProfile>("/api/v1/organizations/" + selected.id);
      const roster = selected.role === "Administrator"
        ? await getJson<MembershipList>("/api/v1/organizations/" + selected.id + "/memberships?limit=25")
        : null;
      if (serial !== sequence.current) return;
      const unchanged = quiet && selectionRef.current?.id === selected.id &&
        selectionRef.current.role === selected.role;
      const nameEdited = unchanged && profileRef.current !== null &&
        profileNameRef.current !== profileRef.current.displayName;
      setSelection(selected);
      setProfile(org);
      if (!nameEdited) setProfileName(org.displayName);
      setMembers(roster?.memberships ?? []);
      setNextAfter(roster?.nextAfter ?? null);
      if (quiet) setError(notice);
    } catch (cause) {
      if (serial !== sequence.current) return;
      if (!transient(cause)) clearProtected();
      fail(cause);
    } finally {
      reloads.current -= 1;
      if (serial === sequence.current) setLoading(false);
    }
  }, [clearProtected, fail]);

  const lastInvalidation = useRef(0);
  const onReferenceAccessInvalidated = useCallback((message: string) => {
    if (message === SESSION_EXPIRED_TEXT) {
      sequence.current += 1;
      onSessionEnded();
      return;
    }
    const now = Date.now();
    const repeated = now - lastInvalidation.current < 10_000;
    lastInvalidation.current = now;
    // Several workspaces can report the same revocation at once. The first report already
    // started the authoritative reload; a second report must not cancel it and strand an
    // empty organization list.
    if (repeated && reloads.current > 0) return;
    sequence.current += 1;
    clearProtected();
    setOrganizations([]); setListed(false);
    // Reload the authoritative list once. If access is rejected again after that reload has
    // finished, stop and leave the notice so a persistent denial cannot trigger a request loop.
    if (repeated) { setLoading(false); setError(message); return; }
    void refresh(message);
  }, [clearProtected, refresh, onSessionEnded]);

  useEffect(() => {
    void refresh();
    function onVisible() {
      if (document.visibilityState === "visible") void refresh("", true);
    }
    // Access may have changed while the service could not be reached, so it is checked again on the
    // first answer. The open view stays in place while that happens.
    const reconnected = subscribeConnection(() => {
      if (connectionState() === "online" && reloads.current === 0) void refresh("", true);
    });
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      sequence.current += 1;
      reconnected();
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [refresh]);

  // Selecting an organization replaces the whole view. A rejected selection reloads the list, so
  // the page shows the selection the server really holds together with the reason.
  async function change(operation: () => Promise<unknown>) {
    setBusy(true); setError("");
    try {
      await operation();
      await refresh();
    } catch (cause) {
      if (isTransient(cause) || organizationError(cause) === SESSION_EXPIRED_TEXT) fail(cause);
      else await refresh(organizationError(cause));
    } finally { setBusy(false); }
  }

  // An administrator edit leaves the open modules mounted. Lost access still clears everything; a
  // refused edit reloads the current values and keeps the reason on screen.
  async function act(operation: () => Promise<unknown>) {
    setBusy(true); setError(""); setSaved("");
    try {
      await operation();
      await refresh("", true);
      setSaved("Changes saved.");
    } catch (cause) {
      if (accessLost(cause)) { clearProtected(); fail(cause); }
      else if (isTransient(cause)) fail(cause);
      else await refresh(organizationError(cause), true);
    } finally { setBusy(false); }
  }

  async function choose(id: string) {
    sequence.current += 1;
    clearProtected();
    await change(() => mutate("PUT", "/api/v1/auth/session/organization", { organizationId: id }));
  }

  async function clearSelection() {
    sequence.current += 1;
    clearProtected();
    await change(() => mutate("DELETE", "/api/v1/auth/session/organization"));
  }

  async function updateProfile(event: FormEvent) {
    event.preventDefault();
    if (!selection || !profile) return;
    await act(() => mutate("PATCH", "/api/v1/organizations/" + selection.id,
      { displayName: profileName, expectedVersion: profile.version }));
  }

  async function addMember(event: FormEvent) {
    event.preventDefault();
    if (!selection) return;
    await act(async () => {
      await mutate("PUT", "/api/v1/organizations/" + selection.id + "/memberships/" + newUserId,
        { role: newRole, status: "Active", expectedVersion: null });
      setNewUserId("");
    });
  }

  async function updateMember(member: Membership, role: OrganizationItem["role"],
    status: Membership["status"]) {
    if (!selection) return;
    await act(() => mutate("PUT", "/api/v1/organizations/" + selection.id + "/memberships/" + member.userId,
      { role, status, expectedVersion: member.version }));
  }

  async function removeMember(member: Membership) {
    if (!selection || !window.confirm(t("Remove this member from the selected organization?"))) return;
    await act(() => mutate("DELETE",
      "/api/v1/organizations/" + selection.id + "/memberships/" + member.userId,
      { expectedVersion: member.version }));
  }

  async function loadMore() {
    if (!selection || !nextAfter) return;
    const id = selection.id;
    const next = nextAfter;
    const atStart = sequence.current;
    setBusy(true); setError("");
    try {
      const page = await getJson<MembershipList>(
        "/api/v1/organizations/" + id + "/memberships?limit=25&after=" + encodeURIComponent(next));
      if (sequence.current !== atStart) return;
      setMembers(existing => [...existing, ...page.memberships]);
      setNextAfter(page.nextAfter);
    } catch (cause) {
      if (accessLost(cause)) clearProtected();
      fail(cause);
    } finally { setBusy(false); }
  }

  const role = selection?.role;
  const operational = role === "Analyst" || role === "Manager";
  const reader = operational || role === "Auditor";
  const administrator = role === "Administrator";
  const sections: { id: string; label: string; content: ReactNode }[] = [];
  if (selection && profile) {
    const scope = selection.id + ":" + selection.role;
    if (operational) sections.push(
      { id: "references", label: "Reference data", content:
        <ReferenceDataWorkspace key={scope}
          organizationId={selection.id} canManage={role === "Manager"}
          onAccessInvalidated={onReferenceAccessInvalidated} /> },
      { id: "maritime", label: "Voyages and containers", content:
        <MaritimeWorkspace key={"maritime:" + scope}
          organizationId={selection.id} canManage={role === "Manager"}
          onAccessInvalidated={onReferenceAccessInvalidated} /> },
      { id: "route-map", label: "Planned route map", content:
        <RouteMapWorkspace key={"route-map:" + scope}
          organizationId={selection.id}
          onOpenShipment={shipmentId => setNotificationTarget(
            { shipmentId, request: --mapOpens.current, focusDetail: true })}
          onAccessInvalidated={onReferenceAccessInvalidated} /> });
    if (reader) sections.push(
      { id: "notifications", label: "Shipment notifications", content:
        <NotificationCenter key={"notifications:" + scope}
          organizationId={selection.id}
          onOpen={target => setNotificationTarget({ ...target, focusDetail: true })}
          onAccessInvalidated={onReferenceAccessInvalidated} /> },
      { id: "shipments", label: "Shipments", content:
        <ShipmentWorkspace key={"shipment:" + scope}
          organizationId={selection.id} canManage={role !== "Auditor"}
          canManageExceptions={role === "Manager"}
          notificationTarget={notificationTarget}
          onAccessInvalidated={onReferenceAccessInvalidated} /> },
      { id: "kpis", label: "Operational KPIs", content:
        <OperationalDashboard key={"analytics:" + scope}
          organizationId={selection.id} isAuditor={role === "Auditor"}
          onAccessInvalidated={onReferenceAccessInvalidated} /> });
    if (import.meta.env.VITE_M18_ENABLED === "true" && role !== "Analyst") sections.push(
      { id: "incidents", label: "IT incidents", content:
        <IncidentWorkspace key={"incidents:" + scope}
          organizationId={selection.id} role={selection.role}
          currentUserId={currentUserId}
          onAccessInvalidated={onReferenceAccessInvalidated} /> });
    if (administrator) sections.push(
      { id: "kpi-grants", label: "KPI read-only Auditor grants", content:
        <KpiGrantPanel key={"kpi-grants:" + selection.id}
          organizationId={selection.id} members={members}
          onAccessInvalidated={onReferenceAccessInvalidated} /> },
      { id: "organization", label: "Organization and memberships", content:
        <section className={ui.module}>
          <h4 className={ui.h4}>{t("Organization and memberships")}</h4>
          <form onSubmit={e => void updateProfile(e)} className={ui.filters}>
            <label className={ui.filter}>{t("Organization display name")}<input value={profileName} maxLength={160} required
                onChange={e => setProfileName(e.target.value)} className={ui.input} />
            </label>
            <button disabled={busy || profileName.trim() === profile.displayName}
              className={ui.primary}>{t("Update profile")}</button>
          </form>
          <h5 className={ui.h5 + " mt-6"}>{t("Memberships")}</h5>
          <form onSubmit={e => void addMember(e)} className={ui.filters}>
            <label className={ui.filter}>{t("Existing account ID")}<input required value={newUserId} onChange={e => setNewUserId(e.target.value)}
                placeholder={t("Account UUID")} className={ui.input} />
            </label>
            <label className={ui.filter}>{t("Role")}<select value={newRole} onChange={e => setNewRole(e.target.value as OrganizationItem["role"])}
                className={ui.input}>
                {roles.map(role => <option key={role} value={role}>{t(role)}</option>)}
              </select>
            </label>
            <button disabled={busy} className={ui.primary}>{t("Add member")}</button>
          </form>
          {saved && <p role="status" className={ui.success}>{t(saved)}</p>}
          <ul className="mt-5 space-y-3">
            {members.map(member => <MembershipRow key={member.userId} member={member}
              currentUserId={currentUserId} locked={busy}
              onUpdate={updateMember} onRemove={removeMember} />)}
          </ul>
          {nextAfter && <button type="button" disabled={busy} onClick={() => void loadMore()}
            className={ui.secondary + " mt-3"}>{t("Load more members")}</button>}
        </section> });
  }

  return (
    <div className={ui.card + " mt-8"} data-testid="organization-workspace">
      <div className={ui.bar}>
        <h2 className={ui.h2}>{t("Organization workspace")}</h2>
        <button type="button" onClick={() => void refresh()} disabled={busy || loading}
          className={ui.secondary}>{t("Refresh access")}</button>
      </div>
      {error && <p role="alert" className={ui.error}>{t(error)}</p>}
      {loading && <p className={ui.loading}>{t("Loading organization access...")}</p>}
      {!loading && listed && organizations.length === 0 &&
        <p className={ui.empty}>{t("No active organization membership. An administrator must grant access before organization operations are available.")}</p>}
      {!loading && organizations.length > 0 && (
        <div className="mt-4">
          <label htmlFor="current-organization" className={ui.label}>{t("Active organization")}</label>
          <select id="current-organization" value={selection?.id ?? ""} disabled={busy}
            onChange={e => e.target.value ? void choose(e.target.value) : void clearSelection()}
            className={ui.input + " max-w-md"}>
            <option value="">{t("Select an organization")}</option>
            {organizations.map(org =>
              <option key={org.id} value={org.id}>{org.displayName} ({t(org.role)})</option>)}
          </select>
          {!selection && !error && !busy && <p className={ui.hint}>{t("Select an organization to open its workspaces.")}</p>}
        </div>
      )}
      {selection && profile && !loading && <>
        <div className={ui.panel}>
          <h3 className={ui.h3}>{profile.displayName}</h3>
          <p className={ui.hint}>{t("Slug:")} {profile.slug} | {t("Role:")} {t(selection.role)}</p>
        </div>
        {sections.length === 0
          ? <p className={ui.notice} data-testid="no-workspace">{t("Your role has no workspace in this release. Your access itself is active.")}</p>
          : <SectionNavigation items={sections} />}
        {sections.map(section => <WorkspaceSection key={section.id} id={section.id}>{section.content}</WorkspaceSection>)}
      </>}
    </div>
  );
}
