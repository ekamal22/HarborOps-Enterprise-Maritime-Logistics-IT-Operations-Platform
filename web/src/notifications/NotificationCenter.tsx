import { useI18n } from "../i18n/useI18n";
import { useCallback, useEffect, useRef, useState } from "react";
import { accessLost, isTransient, organizationError, OrganizationRequestError } from "../auth/organizationClient";
import { listNotifications, notificationCount, updateNotification,
  type NotificationFilter, type NotificationItem } from "./notificationClient";
import ErrorNotice from "../ui/ErrorNotice";
import { ui } from "../ui/styles";

export type NotificationTarget = {
  shipmentId: string;
  exceptionId?: string;
  request: number;
  focusDetail?: boolean;
};

export default function NotificationCenter({ organizationId, onAccessInvalidated,
  onOpen }: {
  organizationId: string;
  onAccessInvalidated: (message: string) => void;
  onOpen: (target: NotificationTarget) => void;
}) {
  const { t, date, number, locale } = useI18n();
  const [filter, setFilter] = useState<NotificationFilter>("All");
  const [items, setItems] = useState<NotificationItem[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [unread, setUnread] = useState<number | null>(null);
  const [unreadCapped, setUnreadCapped] = useState(false);
  const [loading, setLoading] = useState(true);
  const [paging, setPaging] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [listFailed, setListFailed] = useState(false);
  const itemsRef = useRef<NotificationItem[]>([]);
  itemsRef.current = items;
  const serial = useRef(0);
  const openSerial = useRef(0);
  const mounted = useRef(true);
  const activeAbort = useRef<AbortController | null>(null);
  const pagingAbort = useRef<AbortController | null>(null);

  const invalidate = useCallback((cause: unknown) => {
    if (accessLost(cause)) onAccessInvalidated(organizationError(cause));
  }, [onAccessInvalidated]);

  const refresh = useCallback(async (quiet = false) => {
    const run = ++serial.current;
    activeAbort.current?.abort();
    // A fresh first page supersedes any in-flight pagination request.
    pagingAbort.current?.abort();
    pagingAbort.current = null;
    setPaging(false);
    const controller = new AbortController();
    activeAbort.current = controller;
    if (!quiet) setLoading(true);
    setError("");
    try {
      const [page, count] = await Promise.all([
        listNotifications(organizationId,filter,undefined,controller.signal),
        notificationCount(organizationId,controller.signal)
      ]);
      if (!mounted.current || serial.current !== run) return;
      setItems(page.items); setListFailed(false);
      setCursor(page.nextCursor);
      setUnread(count.unreadCount);
      setUnreadCapped(count.unreadCountCapped === true);
    } catch (cause) {
      if (!mounted.current || serial.current !== run ||
          controller.signal.aborted) return;
      // A background refresh that got no answer does not empty a list that was already shown.
      if (!(quiet && isTransient(cause) && itemsRef.current.length > 0)) {
        setItems([]); setCursor(null); setUnread(null); setUnreadCapped(false);
        setListFailed(true);
      }
      setError(organizationError(cause));
      invalidate(cause);
    } finally {
      if (mounted.current && serial.current === run) setLoading(false);
    }
  }, [organizationId,filter,invalidate]);

  useEffect(() => {
    mounted.current = true;
    void refresh();
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible" && !document.hidden)
        void refresh(true);
    },30_000);
    return () => {
      mounted.current = false;
      serial.current++;
      activeAbort.current?.abort();
      pagingAbort.current?.abort();
      pagingAbort.current = null;
      window.clearInterval(timer);
    };
  }, [refresh]);

  const loadMore = async () => {
    if (!cursor || loading || paging || busyId || pagingAbort.current) return;
    const run = serial.current;
    const controller = new AbortController();
    pagingAbort.current = controller;
    setPaging(true); setError("");
    try {
      const page = await listNotifications(organizationId,filter,cursor,controller.signal);
      if (!mounted.current || run !== serial.current) return;
      setItems(current => {
        const seen = new Set(current.map(item => item.id));
        return [...current,...page.items.filter(item => !seen.has(item.id))];
      });
      setCursor(page.nextCursor);
    } catch (cause) {
      if (mounted.current && run === serial.current) {
        setError(organizationError(cause)); invalidate(cause);
      }
    } finally {
      // An older aborted page must never release a newer page's lock.
      if (pagingAbort.current === controller) {
        pagingAbort.current = null;
        if (mounted.current) setPaging(false);
      }
    }
  };

  const change = async (item: NotificationItem, action: "MarkRead" | "Acknowledge") => {
    if (busyId) return;
    const run = serial.current;
    setBusyId(item.id); setError("");
    try {
      const updated = await updateNotification(organizationId,item,action);
      if (!mounted.current || run !== serial.current) return;
      setItems(current => current.map(row => row.id === updated.id ? updated : row));
      await refresh(true);
    } catch (cause) {
      if (mounted.current && run === serial.current) {
        setError(cause instanceof OrganizationRequestError && cause.status === 409
          ? "This notification changed. Refresh and try again."
          : organizationError(cause));
        invalidate(cause);
      }
    } finally {
      // refresh() intentionally advances serial.current after an applied action.
      // Do not strand the mutation lock when that self-initiated refresh completes.
      // Only clear the matching operation on the currently mounted workspace.
      if (mounted.current)
        setBusyId(current => current === item.id ? null : current);
    }
  };

  return <section className={ui.module}
    aria-label={t("In-app shipment notifications")}>
    <div className={ui.bar}>
      <h4 className={ui.h4}>{t("Shipment notifications")}{unread !== null
        ? " (" + t("{count} unread", {count:
            (locale === "en" ? String(unread) : number(unread)) + (unreadCapped ? "+" : "")
          }) + ")" : ""}
      </h4>
      <button type="button" onClick={() => void refresh()}
        disabled={loading || Boolean(busyId)}
        className={ui.secondary}>{t("Refresh notifications")}</button>
    </div>
    <p className={ui.hint}>{t("Based on the last recorded exception evaluation. These alerts do not confirm vessel movement or calculate ETA. Your read state does not change the exception.")}</p>
    <label className={ui.filter + " mt-3 sm:max-w-52"}>{t("Show")}<select value={filter} onChange={event =>
        setFilter(event.target.value as NotificationFilter)}
        className={ui.input}>
        {(["All","Unread","Read","Acknowledged"] as NotificationFilter[]).map(
          value => <option key={value} value={value}>{t(value)}</option>)}
      </select>
    </label>
    {loading && <p role="status" className={ui.loading}>{t("Loading notifications...")}</p>}
    {error && <ErrorNotice message={error} busy={loading}
      onRetry={listFailed ? () => void refresh() : undefined} />}
    {!loading && items.length === 0 && !error && <p className={ui.empty}>{t("No notifications are available for this filter. This does not prove there are no exceptions.")}</p>}
    <ul className="mt-3 space-y-2">
      {items.map(item => <li key={item.id}
        className={ui.row}>
        <p className="font-medium">{t(item.title)}</p>
        <p className="text-xs text-slate-400">
          {t(item.eventLabel)} | {date(item.createdAtUtc)} UTC |
          {" "}{t(item.acknowledgedAtUtc ? "Acknowledged" : item.readAtUtc ? "Read" : "Unread")}
        </p>
        <div className={ui.actions + " mt-2"}>
          <button type="button" onClick={() =>
            onOpen({ shipmentId:item.shipmentId, exceptionId:item.exceptionId,
              request:++openSerial.current })}
            className={ui.secondary}>{t("Open shipment exception")}</button>
          {!item.readAtUtc && <button type="button" disabled={Boolean(busyId)}
            onClick={() => void change(item,"MarkRead")}
            className={ui.secondary}>{t("Mark read")}</button>}
          {!item.acknowledgedAtUtc && <button type="button"
            disabled={Boolean(busyId)} onClick={() => void change(item,"Acknowledge")}
            className={ui.secondary}>{t("Acknowledge notification")}</button>}
        </div>
      </li>)}
    </ul>
    {cursor && <button type="button" onClick={() => void loadMore()}
      disabled={loading || paging || Boolean(busyId)}
      className={ui.secondary + " mt-3"}>
      {t(paging ? "Loading..." : "Load more notifications")}
    </button>}
  </section>;
}
