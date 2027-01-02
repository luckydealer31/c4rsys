import { useCallback, useRef, useState, type ReactNode } from "react";

import { useDismiss } from "../../components/useDismiss";
import { useTranslation } from "react-i18next";
import { Link, useSearchParams } from "react-router";

import type { Booking, ExtraService, ServiceLine, DeliveryService } from "../../api/types";
import { useApi } from "../../api/queries";
import { Card, FilterTabs, Loading, SortArrow, Switch } from "../../components/ui";
import { HeadMenu, Ticks } from "../vehicles/fleetColumns";

/** A cell of a text; an empty one stays empty, without a dash (customer's decision of 19.12.2026). */
/** The client of a line: a link that opens the card, for who may see the clients (customer's
 * remark of 02.01.2027). */
function ClientLink({ id, name }: { id: string | null | undefined; name: string | null | undefined }) {
  const can = useCan();
  const company = useCompany();
  if (!name || name === "—") return null;
  if (!id || !(can("client.list") || can("client.find"))) return <>{name}</>;
  return <Link to={companyPath(company, `/clients/${id}`)}>{name}</Link>;
}

function TextCell({ text }: { text: string | null | undefined }) {
  return <td>{text && text !== "—" ? text : null}</td>;
}
import { companyPath, useCan, useCompany } from "../../layout/CompanyShell";
import { SectionTabs } from "../../layout/SectionTabs";
import { InSubBar, SubBar } from "../../layout/SubBar";
import { useFirstTab } from "../../layout/tabOrder";
import { useColumns } from "../../components/columns";
import { PeriodControl, useStoredDates } from "../../components/PeriodControl";
import { useKept } from "../../components/kept";
import { formatMoment, toLocalInput } from "../../time";
import { useClientNames } from "../clients/useClientNames";
import { useOrders } from "../orders/OrdersPage";
import { SectionSearch } from "../search/SearchPage";
import { useLocations } from "../settings/LocationsPage";
import { useTagMatch } from "../tags/Tags";
import { unitText, useTariffs } from "../tariffs/TariffsPage";
import { Park } from "./Park";
import { mayTrips, TripsView } from "../trips/TripsPage";
import { ScheduleTab } from "../vehicles/SchedulePage";
import { useRentals, useVehicles } from "../vehicles/VehiclesPage";
import { DeliveryServiceWindow, useDeliveryServices } from "../trips/DeliveryMoney";

// The lists of the section — rentals with bookings, and the ordered services — are filtered the
// same way (decisions of 16–17.11.2026): both kinds, the main one or the bookings alone; the
// cancelled ones of either are switched on apart, off by itself; the location; the days of the
// start; put by the number of the order, the newest first, turned over from the heading.
// The cancelled ones are switched on by a switch and then stand among the rest, or are not
// shown (customer's decision of 11.12.2026, in place of the tab of the same day).
type ListKind = "all" | "main" | "bookings";

function useListFilters(name: string) {
  const company = useCompany();
  const [kind, setKind] = useState<ListKind>("all");
  const [cancelled, setCancelled] = useState(false);
  // What a column is narrowed by — chosen from its heading, as in the park (customer's decision
  // of 11.12.2026): the names, by the key of the column. Kept for the user between the visits
  // (customer's decision of 19.12.2026).
  const [kept, keep] = useKept<{ places: Record<string, string[]> }>(`${name}:${company.public_id}`, { places: {} });
  const places = kept.places;
  const setPlaces = (next: Record<string, string[]>) => keep({ places: next });
  const [from, to, setDates] = useStoredDates(`c4r.dates.${company.public_id}.${name}`);
  // By the number, the newest first, until a heading is pressed: by the number, by the start or
  // by the end, one way or the other (customer's decision of 19.12.2026).
  const [order, setOrder] = useState<ListOrder>({ by: "number", desc: true });
  return { kind, setKind, cancelled, setCancelled, places, setPlaces, from, to, setDates, order, setOrder };
}
type ListOrder = { by: "number" | "start" | "end"; desc: boolean };
type ListFilters = ReturnType<typeof useListFilters>;

/** Whether a row passes: what it is, whether it is cancelled, where — by the columns of the
 * locations, each with the name the row shows in it — and on which day it starts. */
function passes(f: ListFilters, row: { booking: boolean; cancelled: boolean; places: Record<string, string | undefined>; day: string }) {
  return (
    (f.cancelled || !row.cancelled) &&
    (f.kind === "all" || (f.kind === "bookings") === row.booking) &&
    Object.entries(f.places).every(([column, chosen]) => !chosen.length || chosen.includes(row.places[column] ?? "")) &&
    (!f.from || row.day >= f.from) &&
    (!f.to || (row.day !== "" && row.day <= f.to))
  );
}

/** The day of a moment in a time zone, as the fields of the dates give it. */
function dayIn(moment: string | null, zone: string) {
  return moment ? new Intl.DateTimeFormat("en-CA", { timeZone: zone }).format(new Date(moment)) : "";
}

/** By the number of the register (customer's decision of 11.12.2026: not by the order); a
 * record without a number stands by the order of creation — the identifiers grow with time. */
function byNumber<T extends { id: string; number: number | null }>(rows: T[], desc: boolean) {
  return [...rows].sort((a, b) => {
    const [x, y] = [a.number ?? 0, b.number ?? 0];
    const order = x !== y ? x - y : a.id < b.id ? -1 : 1;
    return desc ? -order : order;
  });
}

/** The rows in the order of the list: by the number, or by the moment of the start or of the
 * end the row shows — the rows without that moment stand last either way. */
function ordered<T extends { id: string; number: number | null }>(
  rows: T[],
  order: ListOrder,
  moments: { start: (row: T) => string | null; end: (row: T) => string | null },
) {
  if (order.by === "number") return byNumber(rows, order.desc);
  const at = (row: T) => {
    const moment = moments[order.by as "start" | "end"](row);
    return moment ? new Date(moment).getTime() : null;
  };
  return byNumber(rows, true).sort((a, b) => {
    const [x, y] = [at(a), at(b)];
    if (x === null || y === null) return x === y ? 0 : x === null ? 1 : -1;
    return order.desc ? y - x : x - y;
  });
}

function ListBar({ f, main }: { f: ListFilters; main: string }) {
  const { t } = useTranslation();
  const company = useCompany();
  const today = toLocalInput(new Date(), company.timezone ?? "UTC").slice(0, 10);
  const kinds: [ListKind, string][] = [
    // «All», not «Rentals and bookings»: the tab of the section already says what the list is
    // (customer's decision of 11.12.2026).
    ["all", t("common.all")],
    ["main", main],
    ["bookings", t("rentals.filter_bookings")],
  ];
  return (
    <InSubBar>
    <div className="tabs-bar">
      <FilterTabs items={kinds} value={f.kind} onChange={f.setKind} />
      <div className="tabs-after">
        <Switch name={t("rentals.filter_cancelled")} checked={f.cancelled} onChange={f.setCancelled}>
          {t("rentals.filter_cancelled")}
        </Switch>
      </div>
      {/* The days of the start in one control (customer's decisions of 20.11.2026): the calendar
          alone while everything is shown; a date or a period chosen in it stands beside it with
          the arrows. The search of the section stands a line higher, with the tabs
          of the section (customer's decision of 12.12.2026). */}
      <div className="bar-end">
        <PeriodControl from={f.from} to={f.to} today={today} onDates={f.setDates} />
      </div>
    </div>
    </InSubBar>
  );
}

/** The names a column offers to choose from: those of the rows, each once, by the alphabet. */
function namesOf(values: (string | null | undefined)[]) {
  return [...new Set(values.filter((value): value is string => Boolean(value)))].sort((a, b) => a.localeCompare(b));
}

/** The filters with the choices of the columns kept to what the columns offer now: a name that
 * is gone from the list — a state no row is in any more — narrows nothing. */
function offering(f: ListFilters, offered: Record<string, string[]>): ListFilters {
  const places = Object.fromEntries(
    Object.entries(f.places).map(([column, chosen]) => {
      const names = offered[column];
      return [column, names ? chosen.filter((one) => names.includes(one)) : chosen];
    }),
  );
  return { ...f, places };
}

/** The heading of a column with a choice: pressed, it opens the names to tick, with «Show all»
 * first — as in the park (customer's decision of 11.12.2026). So the locations, and — as in the
 * trips — the vehicle, the client and the state (customer's decision of 19.12.2026). With one
 * name there is nothing to choose from, and the heading is plain. */
function PlaceHead({
  f,
  column,
  label,
  names,
  col,
  narrow = false,
  lock = false,
  width,
}: {
  col: string;
  f: ListFilters;
  column: string;
  label: string;
  names: string[];
  narrow?: boolean;
  lock?: boolean;
  width?: string;
}) {
  const chosen = f.places[column] ?? [];
  if (names.length < 2) return (
      <th className={narrow ? "narrow-place" : undefined} style={width ? { width } : undefined} data-col={col} data-lock={lock ? "" : undefined}>
        {label}
      </th>
    );
  return (
    <HeadMenu label={label} col={col} lock={lock} width={width} sorted={null} narrowed={chosen.length > 0} className={narrow ? "narrow-place" : ""}>
      <Ticks values={names} chosen={chosen} onChange={(next) => f.setPlaces({ ...f.places, [column]: next })} />
    </HeadMenu>
  );
}

/** Whether the text of the search stands in one of the words of a row. */
function hasText(q: string, words: (string | number | null | undefined)[]) {
  const needle = q.trim().toLowerCase();
  return !needle || words.some((word) => word !== null && word !== undefined && String(word).toLowerCase().includes(needle));
}

/** The heading of the number of the order: a click turns the list over. */
/** The heading of the number of the register: the list is ordered by it, one way or the other
 * (customer's decision of 11.12.2026). The word stands over the numbers, the arrow after it
 * (customer's remark of 19.12.2026: the heading and the numbers begin at one place). */
function NumberHead({ f }: { f: ListFilters }) {
  const { t } = useTranslation();
  const mine = f.order.by === "number";
  return (
    <th className="number-col" data-col="number" data-lock="" aria-sort={mine ? (f.order.desc ? "descending" : "ascending") : undefined}>
      <button type="button" className="link number-sort" onClick={() => f.setOrder({ by: "number", desc: mine ? !f.order.desc : true })}>
        <span>{t("rentals.number_column")}</span>
        {/* The arrow stands only at the column the list is ordered by (customer's decision of
            20.12.2026). */}
        {mine ? <SortArrow down={f.order.desc} /> : null}
      </button>
    </th>
  );
}

/** The heading of the start or of the end: pressed, the list is ordered by that moment — the
 * earliest first, pressed again — the latest first (customer's decision of 19.12.2026). */
function MomentHead({ f, by, label }: { f: ListFilters; by: "start" | "end"; label: string }) {
  const mine = f.order.by === by;
  return (
    <th data-col={by} aria-sort={mine ? (f.order.desc ? "descending" : "ascending") : undefined}>
      <button type="button" className="link number-sort moment-sort" onClick={() => f.setOrder({ by, desc: mine ? !f.order.desc : false })}>
        <span>{label}</span>
        {/* The arrow stands only at the column the list is ordered by (customer's decision of
            20.12.2026). */}
        {mine ? <SortArrow down={f.order.desc} /> : null}
      </button>
    </th>
  );
}

/** A line of the menu of a state: where it leads and, for the window of the record, the action
 * the window is opened for. */
type StateAction = { text: string; to: string; start?: string };

/** The state of a record in a column of its own, as that of a trip (customer's decision of
 * 19.12.2026, instead of the dot before the number). Pressed, it shows what may be done with the
 * record in this state; every line opens the window of the record at its action. With nothing
 * to do it is a plain badge, as that of a trip: the record is opened by its number (customer's
 * remark of 19.12.2026). */
function StateCell({ label, items }: { label: string; items: StateAction[] }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLSpanElement>(null);
  const close = useCallback(() => setOpen(false), []);
  useDismiss(open, close, root);
  if (!items.length) {
    return (
      <td className="state-col">
        <span className="badge">{label}</span>
      </td>
    );
  }
  return (
    <td className="state-col">
      <span className="row-menu state-menu" ref={root}>
        <button
          type="button"
          className="badge badge-button"
          aria-label={t("rentals.park_state_actions", { state: label })}
          aria-haspopup="true"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
        >
          {label}
        </button>
        {open ? (
          // The column is the last one: the menu opens to the left, not past the edge.
          <span className="popup state-pop to-left" role="menu">
            {items.map((item) => (
              <Link key={item.text} role="menuitem" className="menu-row" to={item.to} data-start={item.start} onClick={close}>
                {item.text}
              </Link>
            ))}
          </span>
        ) : null}
      </span>
    </td>
  );
}

/** The number of a record in the register: a number of its own, the state stands in its column. */
function NumberCell({
  number,
  to,
  children,
}: {
  number: number | null;
  /** What the number opens: the record itself (customer's remark of 18.12.2026). */
  to?: string;
  children?: ReactNode;
}) {
  const text = number ? `№ ${number}` : "";
  return (
    <td className="number-col">
      <span className="number-cell">
        {to ? (
          <Link to={to}>{text}</Link>
        ) : (
          <span>{text}</span>
        )}
      </span>
      {children}
    </td>
  );
}

function OrderCell({ id, numbers }: { id: string; numbers: Map<string, number> }) {
  const company = useCompany();
  return <td>{numbers.has(id) ? <Link to={companyPath(company, `/orders/${id}`)}>№ {numbers.get(id)}</Link> : null}</td>;
}

type Tab = "schedule" | "rentals" | "trips" | "services" | "park" | "catalog";

/** The rental section (customer's decision of 11.11.2026): bookings and rentals; the ordered
 * extra services, linked to rentals and standalone; the tariffs and the catalog of services,
 * where they are created and changed. The actions stand in a column on the right. */
export function RentalsPage() {
  const { t } = useTranslation();
  const company = useCompany();
  const can = useCan();
  const [params, setParams] = useSearchParams();
  // The schedule and the trips are tabs of the rental (customer's decision of 14.11.2026). The
  // order is the customer's of 17.11.2026: rentals and bookings, the schedule, the ordered
  // services, the trips, the park, the tariffs and services; a user puts their own order
  // (SectionTabs), and the section opens on the first tab of that order.
  const TABS: Tab[] = ["rentals", "schedule", "services", ...(mayTrips(can) ? (["trips"] as Tab[]) : []), "park", "catalog"];
  const firstTab = useFirstTab("rentals");
  const tab: Tab = TABS.find((key) => key === params.get("tab")) ?? firstTab(TABS) ?? "rentals";
  const lines = useApi<{ lines: ServiceLine[] }>(
    ["service-lines", company.public_id],
    `/c/${company.public_id}/service-lines`,
    can("order.view") || can("rental.view"),
  );
  // Short names and no plus (customer's decision of 11.12.2026): «Rental», «Booking».
  const booking: [boolean, string, string] = [can("rental.book"), "/rentals/book", t("rentals.side_booking")];
  const actions: [boolean, string, string][] =
    tab === "rentals" || tab === "schedule"
      ? [[can("rental.issue"), "/rentals/new", t("rentals.side_rental")], booking]
      : tab === "trips"
        ? [
            // The buttons of the trips stand with those of the other tabs, at the right.
            [can("delivery.create"), "/rentals?tab=trips&new=1", t("trips.new")],
          ]
      : tab === "park"
        ? // A new vehicle is begun from the line of the park itself (customer's decision of 07.12.2026).
          []
      : tab === "services"
        ? [
            // «New service», «Booking» (customer's decision of 14.12.2026): a service is sold
            // here from the catalogue, not created — that is done on «Tariffs and services»;
            // the booking is named as the one of a rental, the tab says it is of a service.
            [can("order.create"), "/rentals/services/order?mode=now", t("rentals.side_service")],
            [can("order.create"), "/rentals/services/order", t("rentals.side_booking")],
          ]
        : [
            // The three buttons stand together; a delivery service is filled in a window
            // (customer's decision of 02.01.2027).
            [can("tariff.create"), "/rentals/tariffs/new", t("rentals.action_tariff")],
            [can("tariff.create"), "/rentals/services/new", t("rentals.action_catalog_service")],
            [can("delivery.catalog"), "/rentals?tab=catalog&new=1", t("rentals.action_delivery_service")],
          ];
  const allowed = actions.filter(([may]) => may);
  // One search for the section: what is typed stays when another tab is opened, and each tab
  // narrows its own list by it. The tabs that have nothing to search yet show no field.
  const [q, setQ] = useState("");
  return (
    <div className="page full">
      <h1 className="sr-only">{t("nav.rentals")}</h1>
      {/* The search of the section and the buttons that begin a record stand in the line of the
          tabs of the section, at its right end (customer's decision of 12.12.2026): the search
          is of the whole section, not of one tab, and with the buttons up there the list takes
          the whole width of the page. */}
      <div>
        <div className="under-tabs">
          <SectionTabs
            section="rentals"
            current={tab}
            tabs={TABS.map((key) => ({ key, text: t(`rentals.tab_${key}`) }))}
            onSelect={(key) => setParams({ tab: key })}
            end={
                <div className="section-end">
                  <SectionSearch compact value={q} onSearch={setQ} />
                </div>
            }
          />
          {/* Nothing but the search stands in the line of the tabs; the buttons that begin a
              record stand below it (customer's decision of 13.12.2026). How they are laid out
              is not decided yet: for now they stand in a row at the right, beside the filters. */}
          <SubBar
            end={allowed.length ? (
            <div className="section-actions" role="group" aria-label={t("vehicles.actions_title")}>
              {allowed.map(([, path, label]) => (
                <Link key={path} className="button secondary" to={companyPath(company, path)}>
                  {label}
                </Link>
              ))}
            </div>
          ) : null}
          >
          {tab === "schedule" ? <ScheduleTab q={q} /> : null}
          {tab === "trips" ? <TripsView actions={false} q={q} /> : null}
          {tab === "rentals" ? <RentalsList lines={lines.data?.lines ?? []} q={q} /> : null}
          {tab === "services" ? <OrderedServices lines={lines.data?.lines ?? []} loading={lines.isLoading} q={q} /> : null}
          {tab === "park" ? <Park q={q} /> : null}
          {tab === "catalog" ? <Catalog q={q} /> : null}
          </SubBar>
        </div>
      </div>
    </div>
  );
}

/** Ordered extra services: each is a record of its own, also when it belongs to a rental. The
 * list says nothing of that rental (decision of 12.12.2026) — the card of the service will. */
function OrderedServices({ lines, loading, q }: { lines: ServiceLine[]; loading: boolean; q: string }) {
  const { t, i18n } = useTranslation();
  const company = useCompany();
  // Filtered as the rentals are (decision of 17.11.2026). A service not started yet is a
  // booking, and stays one when it is cancelled before its start.
  const raw = useListFilters("services");
  const cols = useColumns("services");
  // The rental a service belongs to: a column for whoever wants it (customer's remark of
  // 12.12.2026), not shown until it is put on.
  const can = useCan();
  const rentals = useRentals(can("rental.view"));
  const vehicles = useVehicles();
  const vehicleName = new Map((vehicles.data?.vehicles ?? []).map((v) => [v.id, v.name]));
  const rentalOf = new Map((rentals.data?.rentals ?? []).map((r) => [r.id, r]));
  const orders = useOrders();
  const orderNumber = new Map((orders.data?.orders ?? []).map((o) => [o.id, o.number]));
  // The client of a service is the client of its order (customer's remark of 12.12.2026).
  const clientNames = useClientNames();
  const orderClient = new Map((orders.data?.orders ?? []).map((o) => [o.id, clientNames.get(o.client_id ?? "")]));
  const orderClientId = new Map((orders.data?.orders ?? []).map((o) => [o.id, o.client_id]));
  const known = useLocations().data?.locations ?? [];
  const placeName = new Map(known.map((l) => [l.id, l.name]));
  const all = lines;
  // The clients and the states to choose from are those of the rows on the list; the cancelled
  // ones are offered while they are switched on.
  const offered = {
    client: namesOf(all.map((line) => orderClient.get(line.order_id))),
    state: ["planned", "started", "completed", "cancelled"]
      .filter((state) => (state !== "cancelled" || raw.cancelled) && all.some((line) => line.state === state))
      .map((state) => t(`services.state_${state}`)),
  };
  const f = offering(raw, offered);
  lines = ordered(
    all.filter(
      (line) =>
        passes(f, {
          booking: line.state === "planned" || (line.state === "cancelled" && !line.actual_start),
          cancelled: line.state === "cancelled",
          places: {
            place: placeName.get(line.location_id ?? ""),
            client: orderClient.get(line.order_id),
            state: t(`services.state_${line.state}`),
          },
          day: dayIn(line.actual_start ?? line.period?.start ?? null, line.time_zone),
        }) &&
        hasText(q, [
          line.name,
          line.equipment?.public_id,
          orderNumber.get(line.order_id),
          orderClient.get(line.order_id),
        ]),
    ),
    f.order,
    { start: (line) => line.actual_start ?? line.period?.start ?? null, end: (line) => line.actual_end ?? line.period?.end ?? null },
  );
  return (
    <>
      <ListBar f={f} main={t("rentals.filter_services")} />
    <Card>
      {cols.button}
      {loading ? <Loading /> : null}
      {!loading && all.length === 0 ? <p className="muted">{t("services.no_lines")}</p> : null}
      {all.length > 0 && lines.length === 0 ? <p className="muted">{t("rentals.none_found")}</p> : null}
      {/* The headings stay while nothing is found: what a column is narrowed by is taken off
          from its heading. */}
      {all.length ? (
        <div className="table-scroll">
          <table ref={cols.ref}>
            <thead>
              <tr>
                <NumberHead f={f} />
                <th style={{ width: "24%" }} data-col="service" data-lock="">
                  {t("rentals.service_name")}
                </th>
                <PlaceHead f={f} column="client" col="client" width="20%" label={t("rentals.client")} names={offered.client} />
                <th data-col="rental" data-off="">
                  {t("rentals.rental")}
                </th>
                {/* The location, the start and the end (customer's remark of 11.12.2026). */}
                <PlaceHead f={f} column="place" col="location" label={t("vehicles.location")} names={known.map((l) => l.name)} />
                <MomentHead f={f} by="start" label={t("rentals.start")} />
                <MomentHead f={f} by="end" label={t("rentals.end")} />
                <th style={{ width: 84 }} data-col="order">
                  {t("orders.order")}
                </th>
                <th data-col="amount">{t("rentals.amount")}</th>
                <PlaceHead f={f} column="state" col="state" label={t("rentals.state")} names={offered.state} />
              </tr>
            </thead>
            <tbody>
              {lines.map((line) => (
                <tr key={line.id}>
                  {/* The service is opened by its number, as a rental (customer's remark of 18.12.2026). */}
                  <NumberCell
                    number={line.number}
                    to={companyPath(company, `/rentals/service-lines/${line.id}`)}
                  />
                  <td>
                    {line.name}
                    {line.equipment ? <span className="muted small"> · {line.equipment.public_id}</span> : null}
                  </td>
                  <td>
                    <ClientLink id={orderClientId.get(line.order_id)} name={orderClient.get(line.order_id)} />
                  </td>
                  {rentalOf.get(line.rental_id ?? "") ? (
                    <td>
                      <Link to={companyPath(company, `/rentals/${line.rental_id}`)}>
                        № {rentalOf.get(line.rental_id ?? "")?.number}
                      </Link>{" "}
                      {vehicleName.get(rentalOf.get(line.rental_id ?? "")?.vehicle_card_id ?? "")}
                    </td>
                  ) : (
                    <TextCell text={null} />
                  )}
                  <TextCell text={placeName.get(line.location_id ?? "")} />
                  {/* The actual start and end when there are ones; else those of the booked period. */}
                  <TextCell
                    text={
                      (line.actual_start ?? line.period?.start)
                        ? formatMoment(line.actual_start ?? line.period?.start ?? null, line.time_zone, i18n.language)
                        : null
                    }
                  />
                  <TextCell
                    text={
                      (line.actual_end ?? line.period?.end)
                        ? formatMoment(line.actual_end ?? line.period?.end ?? null, line.time_zone, i18n.language)
                        : null
                    }
                  />
                  <OrderCell id={line.order_id} numbers={orderNumber} />
                  <td>{line.calculation ? `${line.calculation.amount} ${line.calculation.currency}` : null}</td>
                  <StateCell
                    label={t(`services.state_${line.state}`)}
                    items={(() => {
                      // What its settings allow in this state (§ 13.4.11): a service of a rental
                      // starts and ends with the rental, a standalone one — by itself.
                      const to = companyPath(company, `/rentals/service-lines/${line.id}`);
                      const names: string[] = [];
                      if (line.rental_id) {
                        if (line.state === "planned" && can("rental.issue")) names.push("services.cancel");
                      } else if (can("order.edit")) {
                        if (line.state === "planned") names.push("services.menu_start", "services.cancel");
                        if (line.state === "started") names.push("services.menu_complete");
                      }
                      return names.map((name) => ({ text: t(name), to }));
                    })()}
                  />
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </Card>
    </>
  );
}

/** Tariffs and the catalog of extra services: each opens its own page, where it is changed;
 * new ones are created from the buttons of the column. */
/** An archived block is grey, and its mark stands in the corner: the block is of the same size
 * with it and without (customer's remark of 14.12.2026). */
const tileClass = (state: string) => `catalog-tile${state === "archived" ? " archived" : ""}`;

function Catalog({ q }: { q: string }) {
  const { t } = useTranslation();
  const company = useCompany();
  const tariffs = useTariffs();
  const services = useApi<{ services: ExtraService[] }>(
    ["extra-services", company.public_id],
    `/c/${company.public_id}/extra-services`,
  );
  // The archived tariffs and services are not listed until they are switched on (customer's
  // decision of 18.11.2026): with time there are many of them, and they are rarely needed.
  const [archived, setArchived] = useState(false);
  // The tariffs, the services and the delivery services stand on one page, a block each, with no
  // tabs between them; one switch shows the archived ones of all three (customer's decision of
  // 02.01.2027, instead of the three lists under tabs of 14.12.2026). «Services», not «extra
  // services»: they are sold by themselves too (customer's decision of 14.12.2026). The delivery
  // services are a name and a base price for a client's order (§ 15.2.6).
  const can = useCan();
  const [params, setParams] = useSearchParams();
  const mayDelivery = can("delivery.catalog") || can("delivery.view") || can("delivery.create");
  const delivery = useDeliveryServices(mayDelivery);
  const [opened, setOpened] = useState<DeliveryService | null>(null);
  const creating = mayDelivery && params.get("new") === "1";
  // The last created stands first; the archived ones stand after the others, in the same order
  // (customer's decision of 14.12.2026). The server lists them from the first created one.
  const newestFirst = <T extends { state: string }>(items: T[]) => {
    const back = [...items].reverse();
    return [...back.filter((x) => x.state !== "archived"), ...back.filter((x) => x.state === "archived")];
  };
  const allTariffs = newestFirst(tariffs.data?.tariffs ?? []);
  const allServices = newestFirst(services.data?.services ?? []);
  // The delivery services come by the name; the archived ones stand after the others.
  const byName = delivery.data?.services ?? [];
  const allDelivery = [...byName.filter((x) => x.state !== "archived"), ...byName.filter((x) => x.state === "archived")];
  // The search of the section looks through the names (agent's choice, not confirmed).
  const seen = <T extends { state: string; name: string }>(items: T[]) =>
    items.filter((x) => (archived || x.state !== "archived") && hasText(q, [x.name]));
  const shownTariffs = seen(allTariffs);
  const shownServices = seen(allServices);
  const shownDelivery = seen(allDelivery);
  const anyArchived = [...allTariffs, ...allServices, ...allDelivery].some((x) => x.state === "archived");
  // A block with nothing to show says so under its name (agent's choice, not confirmed).
  const block = (
    key: "tariffs" | "services" | "delivery",
    title: string,
    state: { loading: boolean; loaded: boolean; all: number; shown: number },
    none: string,
    noActive: string,
    tiles: ReactNode,
  ) => (
    <section className="catalog-block" aria-label={title}>
      <h2>{title}</h2>
      {state.loading ? <Loading /> : null}
      {state.loaded && state.all === 0 ? <p className="muted small">{t(none)}</p> : null}
      {state.all > 0 && state.shown === 0 ? <p className="muted small">{t(q.trim() ? "rentals.none_found" : noActive)}</p> : null}
      {/* Blocks, several in a line, with the name and the way of charging only — the prices are
          on the page of the tariff or the service (customer's decision of 14.12.2026). */}
      <div className="catalog-tiles" data-testid={`catalog-${key}`}>
        {tiles}
      </div>
    </section>
  );
  return (
    <>
      {anyArchived ? (
        <InSubBar>
          <div className="tabs-bar">
            <div className="tabs-after">
              <Switch name={t("rentals.catalog_archived")} checked={archived} onChange={setArchived}>
                {t("rentals.catalog_archived")}
              </Switch>
            </div>
          </div>
        </InSubBar>
      ) : null}
      {block(
        "tariffs",
        t("settings.tariffs"),
        { loading: tariffs.isLoading, loaded: Boolean(tariffs.data), all: allTariffs.length, shown: shownTariffs.length },
        "tariffs.none",
        "rentals.catalog_no_active_tariffs",
        shownTariffs.map((tariff) => (
          <Link key={tariff.id} className={tileClass(tariff.state)} to={companyPath(company, `/rentals/tariffs/${tariff.id}`)}>
            <strong>{tariff.name}</strong>
            <span className="muted small">{unitText(tariff, t)}</span>
            {tariff.state === "archived" ? <span className="badge">{t("tariffs.archived")}</span> : null}
          </Link>
        )),
      )}
      {block(
        "services",
        t("rentals.tab_services"),
        { loading: services.isLoading, loaded: Boolean(services.data), all: allServices.length, shown: shownServices.length },
        "services.none",
        "rentals.catalog_no_active_services",
        shownServices.map((service) => (
          <Link key={service.id} className={tileClass(service.state)} to={companyPath(company, `/rentals/services/${service.id}`)}>
            <strong>{service.name}</strong>
            <span className="muted small">{t(`services.pricing_${service.pricing}`)}</span>
            {service.state === "archived" ? <span className="badge">{t("tariffs.archived")}</span> : null}
          </Link>
        )),
      )}
      {mayDelivery
        ? block(
            "delivery",
            t("rentals.catalog_delivery"),
            { loading: delivery.isLoading, loaded: Boolean(delivery.data), all: allDelivery.length, shown: shownDelivery.length },
            "trips.no_services",
            "trips.no_services",
            shownDelivery.map((service) => (
              <button key={service.id} type="button" className={tileClass(service.state)} onClick={() => setOpened(service)}>
                <strong>{service.name}</strong>
                {/* The price is shown in the block (customer's decision of 14.12.2026). */}
                <span className="muted small">
                  {Number(service.price)} {service.currency}
                </span>
                {service.state === "archived" ? <span className="badge">{t("tariffs.archived")}</span> : null}
              </button>
            )),
          )
        : null}
      {opened ? <DeliveryServiceWindow key={opened.id} service={opened} onClose={() => setOpened(null)} /> : null}
      {creating ? <DeliveryServiceWindow service={null} onClose={() => setParams({ tab: "catalog" })} /> : null}
    </>
  );
}

/** Bookings and rentals in one list with a filter by kind; locations are columns of the list
 * (decision of 24.10.2026). The amount is the charged total of the order of the rental; the
 * extra services ordered with a rental are counted in its row (decision of 11.11.2026). */
function RentalsList({ lines, q }: { lines: ServiceLine[]; q: string }) {
  const { t, i18n } = useTranslation();
  const company = useCompany();
  const can = useCan();
  const rentals = useRentals(can("rental.view"));
  const vehicles = useVehicles();
  const locations = useLocations();
  const vehicleName = new Map((vehicles.data?.vehicles ?? []).map((v) => [v.id, v.name]));
  const clientNames = useClientNames();
  const zones = new Map((locations.data?.locations ?? []).map((l) => [l.id, l.timezone ?? "UTC"]));
  const places = new Map((locations.data?.locations ?? []).map((l) => [l.id, l.name]));
  // § 14.3.7, decision В7: exceptions recorded after the transfer wait for a decision.
  const [waiting, setWaiting] = useState(false);
  // The rental opens in a window over the list (customer's decision of 18.12.2026).
  const all = rentals.data?.rentals ?? [];
  const pending = all.filter((r) => r.issue_exception?.state === "pending");
  // What is listed (decision of 16.11.2026): rentals and bookings, rentals alone or bookings
  // alone; the cancelled ones of either are switched on apart, off by itself.
  const raw = useListFilters("rentals");
  const cols = useColumns("rentals");
  // A rental created ahead of its issue is a rental, not a booking (decision of 15.11.2026).
  const awaiting = (r: { state: string; booking?: Booking | null }) => r.state === "booked" && Boolean(r.booking?.direct);
  // A booking stays a booking when it is cancelled; the same for a rental.
  const isBooking = (r: { state: string; booking?: Booking | null }) =>
    r.state === "proposed" || (["booked", "cancelled"].includes(r.state) && Boolean(r.booking) && !r.booking?.direct);
  const startOf = (r: (typeof all)[number]) => r.actual_start ?? r.booking?.planned_start ?? null;
  const zoneOf = (r: (typeof all)[number]) => zones.get(r.issue_location_id ?? "") ?? company.timezone ?? "UTC";
  const orders = useOrders();
  const orderNumber = new Map((orders.data?.orders ?? []).map((o) => [o.id, o.number]));
  const tagged = useTagMatch("rental");
  const gone = (r: { state: string }) => ["cancelled", "annulled"].includes(r.state);
  const stateOf = (r: { state: string; booking?: Booking | null }) => t(awaiting(r) ? "rentals.state_awaiting" : `rentals.state_${r.state}`);
  // The vehicles, the clients and the states to choose from are those of the rows on the list
  // (customer's decision of 19.12.2026); the cancelled ones are offered while they are switched on.
  const listed = all.filter((r) => raw.cancelled || !gone(r));
  const offered = {
    vehicle: namesOf(listed.map((r) => vehicleName.get(r.vehicle_card_id))),
    client: namesOf(listed.map((r) => (r.client_id ? clientNames.get(r.client_id) : null))),
    state: namesOf(listed.map(stateOf)),
  };
  const f = offering(raw, offered);
  const shown = ordered(
    (waiting ? pending : all).filter(
      (r) =>
        passes(f, {
          booking: isBooking(r),
          cancelled: gone(r),
          places: {
            issue: places.get(r.issue_location_id ?? ""),
            back: places.get(r.return_location_id ?? ""),
            vehicle: vehicleName.get(r.vehicle_card_id),
            client: r.client_id ? clientNames.get(r.client_id) : undefined,
            state: stateOf(r),
          },
          day: dayIn(startOf(r), zoneOf(r)),
        }) &&
        (hasText(q, [
          vehicleName.get(r.vehicle_card_id),
          r.client_id ? clientNames.get(r.client_id) : "",
          orderNumber.get(r.order_id),
          r.number,
        ]) ||
          tagged(r.id, q)),
    ),
    f.order,
    // The moments the row shows: a booking — its planned period until the issue (§ 14.1).
    { start: startOf, end: (r) => r.actual_end ?? (r.state === "booked" ? (r.planned_end ?? null) : null) },
  );
  const amounts = new Map(
    (orders.data?.orders ?? []).map((o) => [
      o.id,
      Object.entries(o.amounts)
        .map(([currency, a]) => `${a.charged} ${currency}`)
        .join(", "),
    ]),
  );
  const services = new Map<string, number>();
  for (const line of lines) {
    if (line.rental_id && line.state !== "cancelled") services.set(line.rental_id, (services.get(line.rental_id) ?? 0) + 1);
  }
  return (
    <>
      <ListBar f={f} main={t("rentals.filter_rentals")} />
      <Card>
        {cols.button}
        {pending.length || waiting ? (
          <label className="small">
            <input type="checkbox" checked={waiting} onChange={() => setWaiting(!waiting)} />{" "}
            {t("issue_rules.filter_pending", { count: pending.length })}
          </label>
        ) : null}
        {rentals.isLoading ? <Loading /> : null}
        {rentals.data?.rentals.length === 0 ? <p className="muted">{t("rentals.none")}</p> : null}
        {all.length > 0 && shown.length === 0 ? <p className="muted">{t("rentals.none_found")}</p> : null}
        <div className="table-scroll">
        <table ref={cols.ref}>
          <thead>
            <tr>
              {/* The order of the columns is the customer's of 11.12.2026: the status first — a
                  booking, a rental going on; where it is issued and when, where it is returned
                  and when; the order it belongs to stands before its amount. */}
              <NumberHead f={f} />
              <PlaceHead f={f} column="vehicle" col="vehicle" lock width="20%" label={t("rentals.vehicle")} names={offered.vehicle} />
              {/* The client wider, the two locations narrower and named shortly (customer's remark
                  of 12.12.2026). */}
              <PlaceHead f={f} column="client" col="client" width="20%" label={t("rentals.client")} names={offered.client} />
              <PlaceHead f={f} column="issue" col="issue" narrow label={t("rentals.issue_column")} names={[...places.values()]} />
              <MomentHead f={f} by="start" label={t("rentals.start")} />
              <PlaceHead f={f} column="back" col="back" narrow label={t("rentals.return_column")} names={[...places.values()]} />
              <MomentHead f={f} by="end" label={t("rentals.end")} />
              <th style={{ width: 84 }} data-col="order">
                {t("orders.order")}
              </th>
              <th data-col="amount">{t("rentals.amount")}</th>
              <PlaceHead f={f} column="state" col="state" label={t("rentals.state")} names={offered.state} />
            </tr>
          </thead>
          <tbody>
            {shown.map((rental) => {
              const zone = zoneOf(rental);
              const booking = rental.booking;
              // A booking is shown with its planned period until the issue (§ 14.1).
              const start = rental.actual_start ?? booking?.planned_start ?? null;
              const end = rental.actual_end ?? (rental.state === "booked" ? rental.planned_end : null);
              return (
                <tr key={rental.id}>
                  <NumberCell
                    number={rental.number}
                    to={companyPath(company, `/rentals/${rental.id}`)}
                  >
                    {services.get(rental.id) ? (
                      <span className="badge"> {t("rentals.services_badge", { count: services.get(rental.id) })}</span>
                    ) : null}
                    {booking?.delay_conflict ? <span className="badge"> {t("bookings.delay_badge")}</span> : null}
                    {rental.issue_exception?.state === "pending" || rental.issue_exception?.state === "rejected" ? (
                      <span className="badge"> {t(`issue_rules.badge_${rental.issue_exception.state}`)}</span>
                    ) : null}
                    {/* § 14.3.3: a missing deposit is shown apart from the debt. */}
                    {rental.deposit?.conflict ? (
                      <span className="badge">
                        {" "}
                        {t("deposit.missing_badge", { amount: rental.deposit.missing, currency: rental.deposit.currency })}
                      </span>
                    ) : null}
                  </NumberCell>
                  {/* The rental is opened by its number, not by its vehicle (customer's remark of
                      18.12.2026). */}
                  <td>{vehicleName.get(rental.vehicle_card_id) ?? null}</td>
                  <td>
                    <ClientLink id={rental.client_id} name={rental.client_id ? clientNames.get(rental.client_id) : null} />
                    {booking?.client_missing && rental.state === "booked" ? (
                      <span className="badge">{t("bookings.client_missing_badge")}</span>
                    ) : null}
                  </td>
                  <TextCell text={places.get(rental.issue_location_id ?? "")} />
                  <TextCell text={start ? formatMoment(start, zone, i18n.language) : null} />
                  <TextCell text={places.get(rental.return_location_id ?? "")} />
                  <TextCell text={end ? formatMoment(end, zone, i18n.language) : null} />
                  <OrderCell id={rental.order_id} numbers={orderNumber} />
                  <td>{amounts.get(rental.order_id) || null}</td>
                  <StateCell
                    label={t(awaiting(rental) ? "rentals.state_awaiting" : `rentals.state_${rental.state}`)}
                    items={(() => {
                      const to = companyPath(company, `/rentals/${rental.id}`);
                      const items: StateAction[] = [];
                      if (rental.state === "booked") {
                        if (can("rental.issue")) {
                          items.push({
                            text: t(awaiting(rental) ? "rentals.issue" : "bookings.to_rental"),
                            to: companyPath(company, `/rentals/new?booking=${rental.id}`),
                          });
                        }
                        if (can("rental.book")) {
                          items.push({ text: t("bookings.action_edit"), to, start: "edit" });
                          items.push({
                            text: t(awaiting(rental) ? "rentals.cancel_awaiting" : "bookings.action_cancel"),
                            to,
                            start: "cancel",
                          });
                        }
                      } else if (rental.state === "active") {
                        if (can("rental.accept_return")) items.push({ text: t("rentals.accept_return"), to, start: "return" });
                        if (can("rental.extend")) items.push({ text: t("rentals.menu_extend"), to, start: "extend" });
                      }
                      return items;
                    })()}
                  />
                </tr>
              );
            })}
          </tbody>
        </table>
        </div>
      </Card>
    </>
  );
}
