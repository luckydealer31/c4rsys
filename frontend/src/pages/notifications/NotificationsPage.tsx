import { SectionSearch } from "../search/SearchPage";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useLocation } from "react-router";

import { api } from "../../api/client";
import { useApi } from "../../api/queries";
import type { CompanySummary } from "../../api/types";
import { useCommand } from "../../api/useCommand";
import { Card, ErrorMessage, Field, IconButton, Loading } from "../../components/ui";
import { Icon } from "../../components/icons";
import { useDismiss } from "../../components/useDismiss";
import { deviceTimeZone, formatMoment } from "../../time";
import { DateField } from "../../components/PeriodControl";

export type CentreNotification = {
  id: string;
  company: { public_id: string; name: string };
  location: { id: string; name: string } | null;
  /** § 20.1.5: the context of the location, when applicable. */
  context?: { id: string; type: string } | null;
  kind: "action" | "warning" | "reminder" | "info";
  event: string;
  params: Record<string, string | number | null>;
  object_type: string | null;
  object_id: string | null;
  state: "active" | "done";
  created_at: string;
  last_at: string;
  repeats: number;
  read: boolean;
  /** A recipient by the organisation structure without access to the object (§ 5.2.3). */
  limited?: boolean;
};

const OBJECT_PATHS: Record<string, string> = {
  task: "/tasks/",
  document: "/documents/",
  rental: "/rentals/",
  order: "/orders/",
  vehicle: "/vehicles/",
  client: "/clients/",
  counterparty: "/clients/counterparties/",
  investor: "/clients/investors/",
  profile_link: "/link-requests/",
  owner_request: "/link-requests/",
  service_operation: "/service/operations/",
  delivery: "/trips/",
  employment: "/clients/employees/",
  warehouse_inventory: "/warehouse/inventories/",
  warehouse_operation: "/warehouse/operations/",
  warehouse_item: "/warehouse/items/",
};

/** Where a notification leads: its object; the answer to a request to link opens the block of
 * the link in the card (customer's remark of 25.11.2026). */
function objectHref(n: CentreNotification): string | null {
  const path = n.object_type && n.object_id && OBJECT_PATHS[n.object_type];
  if (!path) return null;
  const answer = n.event === "link.answered" || n.event === "link.data_answered" || n.event === "link.data_given";
  return `/c/${n.company.public_id}${path}${n.object_id}${answer ? "?tab=main#profile-link" : ""}`;
}

// How many notifications the popup of the bell shows; the rest is on the page of all.
const POPUP_ROWS = 8;

/** The bell in the header (§ 20.1.5; З3) with the number of unread notifications. A click
 * opens a popup with the latest active ones — of the current company inside a company, with
 * nothing to choose — so they are seen without leaving the screen; «Open all» leads to the
 * page with the filters (decision of 16.11.2026). */
export function NotificationBell() {
  const { t, i18n } = useTranslation();
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const close = useCallback(() => setOpen(false), []);
  useDismiss(open, close, root);
  const count = useQuery({
    queryKey: ["notifications", "count"],
    queryFn: () => api<{ unread: number }>("/notifications/count"),
    refetchInterval: 60_000,
  });
  const unread = count.data?.unread ?? 0;
  // Inside a company the notifications are of that company and its menu stays. The number
  // counts the unread of every company, so nothing is missed.
  const { pathname } = useLocation();
  const inside = /^\/c\/([^/]+)/.exec(pathname)?.[1] ?? "";
  // The active ones and every unread one: what the number counts is in the list.
  const query = `state=pending${inside ? `&company=${inside}` : ""}`;
  const latest = useApi<{ notifications: CentreNotification[] }>(
    ["notifications", "popup", query],
    `/notifications?${query}`,
    open,
  );
  const items = (latest.data?.notifications ?? []).slice(0, POPUP_ROWS);
  const zone = deviceTimeZone();
  const queryClient = useQueryClient();
  const read = useCommand<Record<string, unknown>, { marked: number }>("/notifications/read");
  // The user's own mark: an informational notification gets it when it is opened from here, any
  // one — by the small button of its row (customer's decisions of 28.11.2026).
  const markRead = async (n: CentreNotification) => {
    if ((await read.run({ ids: [n.id] })) !== null) {
      await queryClient.invalidateQueries({ queryKey: ["notifications"] });
    }
  };
  return (
    <div className="user-menu bell-menu" ref={root}>
      <button
        type="button"
        className="bell"
        aria-label={t("notifications.title")}
        aria-expanded={open}
        data-tip={open ? undefined : t("notifications.title")}
        onClick={() => setOpen(!open)}
      >
        <Icon name="bell" size={22} />
        {unread ? <span className="bell-count">{unread > 99 ? "99+" : unread}</span> : null}
      </button>
      {open ? (
        <div className="popup bell-panel" role="dialog" aria-label={t("notifications.title")}>
          <div className="popup-head">
            <strong>{t("notifications.title")}</strong>
          </div>
          {latest.isLoading ? <Loading /> : null}
          {latest.data && !items.length ? <p className="muted small bell-empty">{t("notifications.none")}</p> : null}
          {items.map((n) => {
            const href = objectHref(n);
            const body = (
              <>
                <span style={{ fontWeight: n.read ? 400 : 600 }}>{notificationText(t, n)}</span>
                <span className="muted small">
                  {t(`notifications.kind_${n.kind}`)} · {formatMoment(n.last_at, zone, i18n.language)}
                  {/* An unread one stays in the list after its cause is gone (decision of
                      20.11.2026): it is told so, as on the page (remark of 09.12.2026). */}
                  {n.state === "done" ? ` · ${t("notifications.cause_gone")}` : ""}
                </span>
              </>
            );
            return (
              <div key={n.id} className="bell-line" data-testid="bell-line">
                {href ? (
                  <Link
                    className="menu-row bell-row"
                    to={href}
                    onClick={() => {
                      close();
                      if (n.kind === "info" && !n.read) void markRead(n);
                    }}
                  >
                    {body}
                  </Link>
                ) : (
                  <div className="menu-row bell-row plain">{body}</div>
                )}
                {n.read ? null : (
                  <IconButton icon="check" label={t("notifications.mark_read")} onClick={() => void markRead(n)} />
                )}
              </div>
            );
          })}
          <Link className="menu-row bell-all" to={inside ? `/c/${inside}/notifications` : "/notifications"} onClick={close}>
            {t("notifications.open_all")}
          </Link>
        </div>
      ) : null}
    </div>
  );
}

export function notificationText(t: (key: string, options?: Record<string, unknown>) => string, n: CentreNotification): string {
  const event = n.event.replaceAll(".", "_");
  if (n.limited) {
    // Only the employee and the fact (§ 5.2.3).
    return t(`notifications.event_${event}_limited`, { ...n.params, defaultValue: n.event });
  }
  if (n.event === "link.answered" && typeof n.params.accepted === "boolean") {
    return t(`notifications.event_link_answered_${n.params.accepted ? "yes" : "no"}`, n.params);
  }
  if (n.event === "task.overdue" && n.params.assignee_name) {
    return t("notifications.event_task_overdue_of", { ...n.params });
  }
  return t(`notifications.event_${event}`, { ...n.params, defaultValue: n.event });
}

/** The notification centre of the user: every company, with filters (§ 20.1.5). Opened inside
 * a company (`current`) it shows that company, with a switch to all of them (decision of
 * 16.11.2026). */
export function NotificationsPage({ current = "" }: { current?: string }) {
  const { t, i18n } = useTranslation();
  const queryClient = useQueryClient();
  const [kind, setKind] = useState("");
  const [state, setState] = useState("pending");
  const [scope, setScope] = useState<"this" | "all">(current ? "this" : "all");
  const [chosenCompany, setCompany] = useState("");
  const company = scope === "this" ? current : chosenCompany;
  const [location, setLocation] = useState<{ id: string; name: string } | null>(null);
  const [contextType, setContextType] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [unread, setUnread] = useState(false);
  const [q, setQ] = useState("");
  const companies = useQuery({
    queryKey: ["companies"],
    queryFn: async () => (await api<{ companies: CompanySummary[] }>("/companies")).companies,
  });
  const several = (companies.data ?? []).length > 1;
  const query = [
    kind && `kind=${kind}`,
    state && `state=${state}`,
    company && `company=${company}`,
    location && `location=${location.id}`,
    contextType && `context_type=${contextType}`,
    from && `from=${from}`,
    to && `to=${to}`,
    unread && "unread=1",
  ]
    .filter(Boolean)
    .join("&");
  const list = useApi<{ notifications: CentreNotification[] }>(["notifications", query], `/notifications?${query}`);
  const read = useCommand<Record<string, unknown>, { marked: number }>("/notifications/read");
  const zone = deviceTimeZone();
  const when = (value: string) => formatMoment(value, zone, i18n.language);
  const refresh = () => queryClient.invalidateQueries({ queryKey: ["notifications"] });
  const items = list.data?.notifications ?? [];
  // The locations of the notifications shown: the centre is the user's own and covers companies
  // where he may not see the list of locations.
  const places = new Map(items.flatMap((n) => (n.location ? [[n.location.id, n.location.name] as const] : [])));
  if (location) places.set(location.id, location.name);
  const needle = q.trim().toLowerCase();
  const found = items
    .map((n) => ({ n, text: notificationText(t, n) }))
    .filter(
      ({ n, text }) =>
        !needle ||
        [text, t(`notifications.kind_${n.kind}`), n.company.name, n.location?.name ?? ""].some((part) =>
          part.toLowerCase().includes(needle),
        ),
    );

  return (
    <div className="page">
      {/* The search of the page (customer's remark of 29.12.2026: no search of the whole company
          in the header, each page searches itself): by what a line of the list shows. */}
      <div className="card-head">
        <h1>{t("notifications.title")}</h1>
        <SectionSearch compact value={q} onSearch={setQ} />
      </div>
      {/* With one company there is nothing to switch between: only the list. */}
      {current && several ? (
        <div className="segmented" role="group" style={{ marginBottom: 16 }}>
          {(["this", "all"] as const).map((key) => (
            <button key={key} type="button" aria-pressed={scope === key} onClick={() => setScope(key)}>
              {t(`notifications.scope_${key}`)}
            </button>
          ))}
        </div>
      ) : null}
      <div className="row">
        <Field label={t("notifications.kind")}>
          <select value={kind} onChange={(e) => setKind(e.target.value)}>
            <option value="">{t("notifications.all")}</option>
            {(["action", "warning", "reminder", "info"] as const).map((k) => (
              <option key={k} value={k}>
                {t(`notifications.kind_${k}`)}
              </option>
            ))}
          </select>
        </Field>
        <Field label={t("notifications.state")}>
          <select value={state} onChange={(e) => setState(e.target.value)}>
            <option value="">{t("notifications.all")}</option>
            <option value="pending">{t("notifications.state_pending")}</option>
            <option value="active">{t("notifications.state_active")}</option>
            <option value="done">{t("notifications.state_done")}</option>
          </select>
        </Field>
        {scope === "all" ? (
          <Field label={t("notifications.company")}>
            <select value={chosenCompany} onChange={(e) => setCompany(e.target.value)}>
              <option value="">{t("notifications.all")}</option>
              {(companies.data ?? []).map((c) => (
                <option key={c.public_id} value={c.public_id}>
                  {c.display_name}
                </option>
              ))}
            </select>
          </Field>
        ) : null}
        <Field label={t("notifications.location")}>
          <select
            value={location?.id ?? ""}
            onChange={(e) => setLocation(e.target.value ? { id: e.target.value, name: places.get(e.target.value) ?? "" } : null)}
          >
            <option value="">{t("notifications.all")}</option>
            {[...places.entries()].map(([id, name]) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </select>
        </Field>
        <Field label={t("notifications.context")}>
          <select value={contextType} onChange={(e) => setContextType(e.target.value)}>
            <option value="">{t("notifications.all")}</option>
            {(["rental", "service", "tyres", "warehouse"] as const).map((c) => (
              <option key={c} value={c}>
                {t(`contexts.${c}`)}
              </option>
            ))}
          </select>
        </Field>
        <Field label={t("notifications.from")}>
          <DateField value={from} onChange={(day) => setFrom(day)} />
        </Field>
        <Field label={t("notifications.to")}>
          <DateField value={to} onChange={(day) => setTo(day)} />
        </Field>
      </div>
      <label className="small">
        <input type="checkbox" checked={unread} onChange={() => setUnread(!unread)} /> {t("notifications.only_unread")}
      </label>
      <div className="actions">
        <button type="button" className="secondary" disabled={read.pending} onClick={() => void read.run({ all: true, ...(scope === "this" ? { company: current } : {}) }).then((r) => (r ? refresh() : undefined))}>
          {t(scope === "this" && several ? "notifications.read_all_here" : "notifications.read_all")}
        </button>
      </div>
      <ErrorMessage error={read.error} />
      <Card>
        {list.isLoading ? <Loading /> : null}
        {list.data && !found.length ? <p className="muted">{t("notifications.none")}</p> : null}
        {found.map(({ n, text }) => {
          const href = objectHref(n);
          return (
            <div key={n.id} className="small" style={{ padding: "8px 0", borderBottom: "1px solid var(--border, #ddd)", fontWeight: n.read ? 400 : 600 }}>
              <span className={`badge ${n.kind === "warning" || n.kind === "action" ? "warn" : ""}`}>{t(`notifications.kind_${n.kind}`)}</span>{" "}
              {href ? <Link to={href}>{text}</Link> : text}
              <div className="muted" style={{ fontWeight: 400 }}>
                {current && n.company.public_id !== current ? (
                  <span className="badge">{t("notifications.other_company", { name: n.company.name })}</span>
                ) : (
                  n.company.name
                )}
                {n.location ? ` · ${n.location.name}` : ""}
                {n.context ? ` · ${t(`contexts.${n.context.type}`)}` : ""} · {when(n.last_at)}
                {n.repeats ? ` · ${t("notifications.repeats", { count: n.repeats })}` : ""}
                {n.state === "done" ? ` · ${t("notifications.state_done")}` : ""}{" "}
                {!n.read ? (
                  <button type="button" className="link" disabled={read.pending} onClick={() => void read.run({ ids: [n.id] }).then((r) => (r ? refresh() : undefined))}>
                    {t("notifications.mark_read")}
                  </button>
                ) : null}
              </div>
            </div>
          );
        })}
      </Card>
    </div>
  );
}
