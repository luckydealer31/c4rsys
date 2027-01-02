import { useQueryClient } from "@tanstack/react-query";
import { Icon } from "../../components/icons";
import { createContext, useCallback, useContext, useRef, useState, type FormEvent, type ReactNode } from "react";

import { useColumns } from "../../components/columns";
import { useDismiss } from "../../components/useDismiss";
import { useTranslation } from "react-i18next";
import { Link, Navigate, useLocation, useParams, useSearchParams } from "react-router";

import { ApiError } from "../../api/client";
import { useApi } from "../../api/queries";
import type { Delivery, DeliveryPoint, JournalEntry, Location } from "../../api/types";
import { JournalTable } from "../settings/EmployeesPage";
import { useCommand } from "../../api/useCommand";
import { PeriodControl, useStoredDates } from "../../components/PeriodControl";
import { useCardsInWindow } from "../../components/kept";
import { Card, ErrorMessage, Field, FilterTabs, IconButton, Loading, Modal, SortArrow, TickCross } from "../../components/ui";
import { OrderLeft, OrderOffer, useOrderOffer } from "../orders/CancelWith";
import { companyPath, useCan, useCompany } from "../../layout/CompanyShell";
import { EMPLOYEE_VIEW } from "../settings/SettingsPage";
import { InSubBar } from "../../layout/SubBar";
import { workHome } from "../../layout/CompanyTabs";
import { deviceTimeZone, formatMoment, fromLocalInput, toLocalInput, zoneShort } from "../../time";
import { useClientNames, useOrders } from "../orders/OrdersPage";
import { useLocations } from "../settings/LocationsPage";
import { useVehicles } from "../vehicles/VehiclesPage";
import { PriceFields, TripExpenses, TripPrice, useDeliveryServices } from "./DeliveryMoney";
import { HeadMenu, Ticks } from "../vehicles/fleetColumns";
import { MomentField } from "../../components/MomentField";

const FINAL: Delivery["state"][] = ["completed", "cancelled", "annulled"];
const TRIP_STATES: string[] = ["planned", "in_transit", "completed", "cancelled", "annulled"];
// A route that was not finished is a result of a completed trip, explained by its comment — not
// a state of its own (customer's decision of 16.12.2026).
const UNFINISHED = "route_unfinished";
const RESULTS = ["handed_to_client", "taken_from_client", "accepted_in_location", "not_handed", UNFINISHED, "other"] as const;
/** The results a trip may end with, by where it leads. */
const resultsFor = (d: Delivery) => RESULTS.filter((r) => r !== "accepted_in_location" || d.to.kind === "location");
type Result = { delivery: Delivery };

function useTrips(query: string, enabled = true) {
  const company = useCompany();
  return useApi<{ deliveries: Delivery[] }>(
    ["deliveries", company.public_id, query],
    `/c/${company.public_id}/deliveries${query ? `?${query}` : ""}`,
    enabled,
  );
}

function useDrivers(enabled: boolean) {
  const company = useCompany();
  return useApi<{ drivers: { id: string; name: string }[] }>(
    ["delivery-drivers", company.public_id],
    `/c/${company.public_id}/deliveries/drivers`,
    enabled,
  );
}

function useRefresh() {
  const queryClient = useQueryClient();
  return async () => {
    for (const key of ["deliveries", "delivery", "delivery-history", "vehicles", "vehicle", "orders", "order"]) {
      await queryClient.invalidateQueries({ queryKey: [key] });
    }
  };
}

export function pointText(point: DeliveryPoint, locations: Location[] | undefined): string {
  const name = locations?.find((l) => l.id === point.location)?.name ?? "—";
  if (point.kind === "location") return name;
  return `${name} / ${point.name || point.address || point.comment || "…"}`;
}

/** Trips: deliveries and internal moves; free ones to take and the driver's own (§ 15.2.4;
 * decision Д-10). */
/** The list of trips is a tab of «Rental» — of «Service» without rental (decision of 14.11.2026). */
export function TripsPage() {
  const company = useCompany();
  return <Navigate to={companyPath(company, `${workHome(company)}?tab=trips`)} replace />;
}

const TRIP_RIGHTS = ["view", "create", "edit", "assign", "take", "start", "finish", "cancel", "correct", "drive", "catalog", "price"].map((r) => `delivery.${r}`);
/** Whether the tab of trips is shown: with any right of trips. */
export function mayTrips(can: (permission: string) => boolean): boolean {
  return TRIP_RIGHTS.some(can);
}

type TripKind = "all" | "mine";
/** The trips without a driver in the choice of drivers. */
const NO_DRIVER = "none";

/** The trips in one list (customer's decision of 20.11.2026): all of them, mine or the free ones
 * — those without a driver — are a choice over the same list, not blocks of their own; the
 * finished ones are switched on apart; the days of the planned start are chosen in the calendar.
 * `actions` — the buttons of the trips above the list; a page that has them elsewhere says no. */
export function TripsView({ actions = true, q = "" }: { actions?: boolean; q?: string }) {
  const { t } = useTranslation();
  const company = useCompany();
  const can = useCan();
  // No tab «Free» (customer's decision of 14.12.2026, on trial): the trips without a driver are
  // chosen from the heading of the column «Driver». One who may look at every trip has «All» and
  // «Mine»; one who may not sees one list — the own trips and, with the right to take, the ones
  // without a driver — and nothing else.
  const seesAll = can("delivery.view");
  const drives = can("delivery.drive") || can("delivery.take");
  const takes = can("delivery.take");
  const kinds: TripKind[] = seesAll ? ["all", ...(drives ? (["mine"] as TripKind[]) : [])] : drives ? ["mine"] : [];
  const [chosen, setChosen] = useState<TripKind | null>(null);
  const kind = chosen && kinds.includes(chosen) ? chosen : (kinds[0] ?? "all");
  // The states are chosen from the heading of their column, as in the list of employees; the
  // switch «Finished» is not kept (customer's decision of 14.12.2026). None chosen — every trip.
  const [states, setStates] = useState<string[]>([]);
  const [drivers, setDrivers] = useState<string[]>([]);
  // The vehicles are chosen from the heading of their column too (customer's remark of 16.12.2026).
  const [vehicles, setVehicles] = useState<string[]>([]);
  // A new trip is filled in a window over the list; created, the list stays (customer's decision
  // of 14.12.2026).
  const [params, setParams] = useSearchParams();
  const mayRecord = useMayRecord();
  const creating = params.get("new") === "1" && (can("delivery.create") || mayRecord);
  const closeNew = () => setParams({ tab: "trips" }, { replace: true });
  const opened = creating ? null : params.get("trip");
  const list = useTrips(kind === "mine" ? "mine=1" : "", kinds.length > 0);
  const free = useTrips("free=1", !seesAll && takes);
  const zone = company.timezone ?? "UTC";
  const [from, to, setDates] = useStoredDates(`c4r.dates.${company.public_id}.trips`);
  const today = toLocalInput(new Date(), zone).slice(0, 10);
  const dayOf = (moment: string | null) =>
    moment ? new Intl.DateTimeFormat("en-CA", { timeZone: zone }).format(new Date(moment)) : "";
  const locations = useLocations();
  // What the search of the section looks through is the agent's choice, not confirmed.
  const needle = q.trim().toLowerCase();
  const found = (d: Delivery) =>
    !needle ||
    [
      String(d.number),
      d.vehicle_name,
      d.driver_name,
      pointText(d.from, locations.data?.locations),
      pointText(d.to, locations.data?.locations),
    ].some((word) => (word ?? "").toLowerCase().includes(needle));
  const own = list.data?.deliveries ?? [];
  const everything = seesAll
    ? own
    : [...own, ...(free.data?.deliveries ?? []).filter((d) => !own.some((o) => o.id === d.id))].sort((a, b) => b.number - a.number);
  // The drivers of the list, the trips without one first.
  const names = new Map<string, string>();
  for (const d of everything) names.set(d.driver_id ?? NO_DRIVER, d.driver_name ?? "");
  const driversOffered = [...names.keys()].sort((a, b) =>
    a === NO_DRIVER ? -1 : b === NO_DRIVER ? 1 : (names.get(a) ?? "").localeCompare(names.get(b) ?? ""),
  );
  const pickedDrivers = drivers.filter((id) => driversOffered.includes(id));
  const vehicleNames = new Map<string, string>();
  for (const d of everything) vehicleNames.set(d.vehicle_card_id, d.vehicle_name ?? "");
  const vehiclesOffered = [...vehicleNames.keys()].sort((a, b) => (vehicleNames.get(a) ?? "").localeCompare(vehicleNames.get(b) ?? ""));
  const pickedVehicles = vehicles.filter((id) => vehiclesOffered.includes(id));
  const offered = TRIP_STATES.filter((state) => everything.some((d) => d.state === state));
  const picked = states.filter((state) => offered.includes(state));
  const shown = everything.filter((d) => {
    if (picked.length && !picked.includes(d.state)) return false;
    if (pickedDrivers.length && !pickedDrivers.includes(d.driver_id ?? NO_DRIVER)) return false;
    if (pickedVehicles.length && !pickedVehicles.includes(d.vehicle_card_id)) return false;
    if (!found(d)) return false;
    if (!from && !to) return true;
    const day = dayOf(d.planned_start);
    return day !== "" && (!from || day >= from) && (!to || day <= to);
  });
  // No wrapper of its own: the line of the filter stands beside the buttons of the section, as
  // in the other lists (customer's remark of 13.12.2026).
  return (
    <>
      {actions && (can("delivery.create") || mayRecord) ? (
        <InSubBar end>
          <div className="section-actions">
            <button type="button" className="secondary" onClick={() => setParams({ tab: "trips", new: "1" })}>
              {t("trips.new")}
            </button>
          </div>
        </InSubBar>
      ) : null}
      {creating ? (
        <Modal wide title={t("trips.new")} onClose={closeNew}>
          <NewTripForm orderId={params.get("order")} vehicle={params.get("vehicle") ?? ""} onCreated={closeNew} />
        </Modal>
      ) : null}
      {opened ? <TripCard id={opened} onClose={closeNew} /> : null}
      {kinds.length ? (
        <>
          {/* The filter is tabs under the tabs, as in the other lists (customer's decision of
              11.12.2026). */}
          <InSubBar>
          <div className="tabs-bar">
            {kinds.length > 1 ? (
              <FilterTabs
                label={t("trips.kinds")}
                items={kinds.map((key): [TripKind, string] => [key, t(`trips.kind_${key}`)])}
                value={kind}
                onChange={setChosen}
              />
            ) : null}
            <div className="bar-end">
              <PeriodControl from={from} to={to} today={today} onDates={setDates} />
            </div>
          </div>
          </InSubBar>
          <Card>
            <TripTable
              items={shown}
              loading={list.isLoading || free.isLoading}
              offered={offered}
              states={picked}
              onStates={setStates}
              drivers={{ offered: driversOffered, chosen: pickedDrivers, onChange: setDrivers, nameOf: (id) => names.get(id) ?? "" }}
              vehicles={{ offered: vehiclesOffered, chosen: pickedVehicles, onChange: setVehicles, nameOf: (id) => vehicleNames.get(id) ?? "" }}
            />
          </Card>
        </>
      ) : null}
    </>
  );
}

function TripTable({
  items,
  loading,
  offered,
  states,
  onStates,
  drivers,
  vehicles,
}: {
  /** The vehicles of the list and the chosen ones. */
  vehicles: { offered: string[]; chosen: string[]; onChange: (chosen: string[]) => void; nameOf: (id: string) => string };
  items: Delivery[];
  loading: boolean;
  /** The states the trips of the list are in: the heading offers only them. */
  offered: string[];
  states: string[];
  onStates: (states: string[]) => void;
  /** The drivers of the list and the chosen ones; `NO_DRIVER` — the trips without a driver. */
  drivers: { offered: string[]; chosen: string[]; onChange: (chosen: string[]) => void; nameOf: (id: string) => string };
}) {
  const { t, i18n } = useTranslation();
  const company = useCompany();
  const can = useCan();
  const locations = useLocations();
  const zone = company.timezone ?? deviceTimeZone();
  // The columns of the list are its user's, as in the other lists (customer's decision of
  // 13.12.2026); for that the list has headings.
  const cols = useColumns("trips");
  // By the number, one way or the other, as the rentals and the services (customer's remark of
  // 19.12.2026); the last trip first until it is turned over. By the start and by the end too
  // (customer's decision of 19.12.2026): the trips without that moment stand last.
  const [order, setOrder] = useState<{ by: "number" | "start" | "end"; desc: boolean }>({ by: "number", desc: true });
  const at = (d: Delivery) => {
    const moment = order.by === "start" ? tripStart(d) : tripEnd(d);
    return moment ? new Date(moment).getTime() : null;
  };
  const sorted = [...items].sort((a, b) => {
    if (order.by !== "number") {
      const [x, y] = [at(a), at(b)];
      if (x !== y) {
        if (x === null || y === null) return x === null ? 1 : -1;
        return order.desc ? y - x : x - y;
      }
      return b.number - a.number;
    }
    return order.desc ? b.number - a.number : a.number - b.number;
  });
  const head = (by: "number" | "start" | "end", label: string) => (
    <th data-col={by} data-lock={by === "number" ? "" : undefined} aria-sort={order.by === by ? (order.desc ? "descending" : "ascending") : undefined}>
      <button
        type="button"
        className={by === "number" ? "link number-sort" : "link number-sort moment-sort"}
        onClick={() => setOrder({ by, desc: order.by === by ? !order.desc : by === "number" })}
      >
        <span>{label}</span>
        {/* The arrow stands only at the column the list is ordered by (customer's decision of
            20.12.2026). */}
        {order.by === by ? <SortArrow down={order.desc} /> : null}
      </button>
    </th>
  );
  if (loading) return <Loading />;
  // Narrowed to nothing, the list keeps its headings: the choice is taken back from them.
  if (items.length === 0 && states.length === 0 && drivers.chosen.length === 0 && vehicles.chosen.length === 0) return <p className="muted">{t("trips.none")}</p>;
  return (
    <>
    {cols.button}
    <div className="table-scroll">
    <table ref={cols.ref}>
      <thead>
        <tr>
          {head("number", t("rentals.number_column"))}
          {/* A heading with a choice is the cell of the heading itself, not a cell inside one: the
              names of the columns stand in one line (customer's remark of 16.12.2026). */}
          {vehicles.offered.length > 1 ? (
            <HeadMenu label={t("trips.vehicle")} col="vehicle" sorted={null} narrowed={vehicles.chosen.length > 0}>
              <Ticks values={vehicles.offered} chosen={vehicles.chosen} onChange={vehicles.onChange} labelOf={vehicles.nameOf} />
            </HeadMenu>
          ) : (
            <th data-col="vehicle">{t("trips.vehicle")}</th>
          )}
          <th data-col="route">{t("trips.route")}</th>
          {head("start", t("trips.start_column"))}
          {head("end", t("trips.end_column"))}
          {drivers.offered.length > 1 ? (
            <HeadMenu label={t("trips.driver")} col="driver" sorted={null} narrowed={drivers.chosen.length > 0}>
              <Ticks
                values={drivers.offered}
                chosen={drivers.chosen}
                onChange={drivers.onChange}
                labelOf={(id) => (id === NO_DRIVER ? t("trips.no_driver") : drivers.nameOf(id))}
              />
            </HeadMenu>
          ) : (
            <th data-col="driver">{t("trips.driver")}</th>
          )}
          {can("order.view") ? <th data-col="order">{t("trips.order")}</th> : null}
          {offered.length > 1 ? (
            <HeadMenu label={t("orders.state")} col="state" sorted={null} narrowed={states.length > 0}>
              <Ticks values={offered} chosen={states} onChange={onStates} labelOf={(state) => t(`trips.state_${state}`)} />
            </HeadMenu>
          ) : (
            <th data-col="state">{t("orders.state")}</th>
          )}
        </tr>
      </thead>
      <tbody>
        {sorted.map((d) => (
          <tr key={d.id}>
            <td>
              {/* The trip opens in a window over the list (customer's remark of 14.12.2026):
                  `TripWindows` catches the link. */}
              <Link to={companyPath(company, `/trips/${d.id}`)}>№ {d.number}</Link>
            </td>
            {/* The vehicle and the driver open their cards, for who may see them (customer's
                remark of 02.01.2027). */}
            <td>
              {d.vehicle_name && can("vehicle.view") ? (
                <Link to={companyPath(company, `/vehicles/${d.vehicle_card_id}`)}>{d.vehicle_name}</Link>
              ) : (
                (d.vehicle_name ?? null)
              )}
            </td>
            <td className="small">{routeText(d, locations.data?.locations, t)}</td>
            <td className="small">{tripStart(d) ? formatMoment(tripStart(d), zone, i18n.language) : null}</td>
            <td className="small">{tripEnd(d) ? formatMoment(tripEnd(d), zone, i18n.language) : null}</td>
            <td>
              {d.driver_id && d.driver_name && EMPLOYEE_VIEW.some(can) ? (
                <Link to={companyPath(company, `/clients/employees/${d.driver_id}`)}>{d.driver_name}</Link>
              ) : (
                (d.driver_name ?? t("trips.no_driver"))
              )}
            </td>
            {can("order.view") ? (
              <td className="small">
                <Link to={companyPath(company, `/orders/${d.order_id}`)}>№ {d.order_number}</Link>
                {d.is_internal ? <span className="muted"> · {t("trips.order_internal")}</span> : null}
              </td>
            ) : null}
            <td>
              <StateMenu d={d} />
            </td>
          </tr>
        ))}
      </tbody>
    </table>
    </div>
    </>
  );
}

/** What the window of a trip opens with, when it is opened for an action. */
type TripStart = "edit" | "cancel" | "finish" | "annul";

/** Opens the window of a trip over the page, at once on the action it is opened for. */
const OpenTrip = createContext<(id: string, start?: TripStart) => void>(() => undefined);

/** The state of a trip in the list, pressed: what may be done with the trip in this state, as
 * the state of a vehicle in the park (customer's remark of 16.12.2026). Every line opens the
 * window of the trip at its action. With nothing to do it is a plain badge. */
function StateMenu({ d }: { d: Delivery }) {
  const { t } = useTranslation();
  const company = useCompany();
  const can = useCan();
  const openTrip = useContext(OpenTrip);
  const [open, setOpen] = useState(false);
  // In the last columns of the list the menu opens to the left, not past the edge.
  const [toLeft, setToLeft] = useState(false);
  const root = useRef<HTMLSpanElement>(null);
  const close = useCallback(() => setOpen(false), []);
  useDismiss(open, close, root);
  const label = t(`trips.state_${d.state}`);
  const look = `badge ${FINAL.includes(d.state) ? "" : "warn"}`;
  const own = d.driver_id !== null && d.driver_id === company.employment?.id;
  const items: { text: string; start?: TripStart }[] = [];
  if (d.state === "planned") {
    if (can("delivery.edit")) items.push({ text: t("trips.edit_button"), start: "edit" });
    if (d.driver_id && (own || can("delivery.start"))) items.push({ text: t("trips.start_button") });
    if (can("delivery.cancel")) items.push({ text: t("trips.cancel_trip"), start: "cancel" });
  } else if (d.state === "in_transit") {
    // A trip in transit is edited too (customer's decision of 17.12.2026).
    if (can("delivery.edit")) items.push({ text: t("trips.edit_button"), start: "edit" });
    if (own || can("delivery.finish")) items.push({ text: t("trips.finish_button"), start: "finish" });
  } else if (d.state === "completed" && can("delivery.correct")) {
    // The annulment is not the editing: it has a form of its own (customer's remark of 16.12.2026).
    items.push({ text: t("trips.edit_button"), start: "edit" }, { text: t("trips.annul_button"), start: "annul" });
  }
  if (!items.length) return <span className={look}>{label}</span>;
  return (
    <span className="row-menu state-menu" ref={root}>
      <button
        type="button"
        className={`${look} badge-button`}
        aria-label={t("rentals.park_state_actions", { state: label })}
        aria-haspopup="true"
        aria-expanded={open}
        onClick={() => {
          const box = root.current?.getBoundingClientRect();
          setToLeft(Boolean(box && box.left > window.innerWidth / 2));
          setOpen(!open);
        }}
      >
        {label}
      </button>
      {open ? (
        <span className={toLeft ? "popup state-pop to-left" : "popup state-pop"} role="menu">
          {items.map((item) => (
            <button
              key={item.text}
              type="button"
              role="menuitem"
              className="menu-row"
              onClick={() => {
                close();
                openTrip(d.id, item.start);
              }}
            >
              {item.text}
            </button>
          ))}
        </span>
      ) : null}
    </span>
  );
}

/** Whether the employee may enter a trip that already happened (as the server checks it). */
export function useMayRecord() {
  const can = useCan();
  return can("vehicle.move") || (can("delivery.create") && can("delivery.start") && can("delivery.finish"));
}

/** When the trip starts: by the plan or, entered afterwards, in fact. */
export function tripStart(d: Delivery): string | null {
  return d.planned_start ?? d.actual_start ?? null;
}

/** The end of a trip in the list, as its start: the planned one, or the actual one of a trip
 * entered without a plan. */
export function tripEnd(d: Delivery): string | null {
  return d.planned_end ?? d.actual_end ?? null;
}

/** A trip there and back is told so: the vehicle returns to the location it leaves. */
export function routeText(d: Delivery, locations: Location[] | undefined, t: (key: string) => string): string {
  if (d.round_trip) return `${pointText(d.from, locations)} → ${t("trips.route_round")}${d.to.comment ? ` (${d.to.comment})` : ""}`;
  return `${pointText(d.from, locations)} → ${pointText(d.to, locations)}`;
}

/** A point of the route in two fields (customer's decision of 15.12.2026): the location of the
 * company, and the address — the one of the location, standing there by itself, or another one
 * typed instead of it. */
function PointFields({
  label,
  locationId,
  setLocationId,
  address,
  setAddress,
  places,
  empty = true,
  fallback = null,
  fixed = false,
  locked = false,
}: {
  label: string;
  locationId: string;
  setLocationId: (v: string) => void;
  /** Typed by hand; `null` — the address of the location. */
  address: string | null;
  setAddress: (v: string) => void;
  places: Location[];
  /** Whether «—» is offered: not where a location is always chosen. */
  empty?: boolean;
  /** The address shown while none is typed, instead of the one of the location. */
  fallback?: string | null;
  /** The location is not chosen here. */
  fixed?: boolean;
  /** The address is the one of the location only. */
  locked?: boolean;
}) {
  const { t } = useTranslation();
  const place = places.find((l) => l.id === locationId);
  return (
    <div className="row trip-point">
      <Field label={label}>
        <select value={locationId} disabled={fixed} onChange={(e) => setLocationId(e.target.value)}>
          {empty ? <option value="">—</option> : null}
          {places.map((l) => (
            <option key={l.id} value={l.id}>
              {l.name}
            </option>
          ))}
        </select>
      </Field>
      <Field label={t("trips.address")} info={locked ? undefined : t("trips.other_hint")}>
        <input
          value={locked ? (place?.address ?? "") : (address ?? fallback ?? place?.address ?? "")}
          disabled={locked || !place}
          onChange={(e) => setAddress(e.target.value)}
        />
      </Field>
    </div>
  );
}

/** A planned delivery or move: the vehicle, where to, the planned time; the driver may come later
 * (§ 15.1.3). From an order, the delivery is in that order; otherwise in an internal one. */
export function NewTripPage() {
  const company = useCompany();
  const [params] = useSearchParams();
  // A new trip is filled in a window over the list (customer's decision of 14.12.2026); the old
  // address opens it there.
  const query = new URLSearchParams({ tab: "trips", new: "1" });
  for (const key of ["order", "vehicle"]) {
    const value = params.get(key);
    if (value) query.set(key, value);
  }
  return <Navigate to={companyPath(company, `${workHome(company)}?${query}`)} replace />;
}

/** The form of a new trip, always in a window: over the list of trips, and over the order it is
 * added to (customer's remarks of 09.12.2026 and 14.12.2026 — nothing is left). */
export function NewTripForm({
  orderId: givenOrder,
  vehicle: initialVehicle = "",
  trip,
  onCreated,
  onCancel,
}: {
  /** Leaves the form without saving: a button beside the saving one. */
  onCancel?: () => void;
  orderId: string | null;
  vehicle?: string;
  /** A planned trip to change: its route and plan (§ 23.6.6). The vehicle, the order and the
   * driver are not changed here. */
  trip?: Delivery;
  onCreated: (id: string) => void | Promise<void>;
}) {

  const { t } = useTranslation();
  const company = useCompany();
  const can = useCan();
  const refresh = useRefresh();
  const vehicles = useVehicles();
  const locations = useLocations();
  const mayRecord = useMayRecord();
  const drivers = useDrivers(can("delivery.assign") || mayRecord);
  const [vehicleId, setVehicleId] = useState(trip?.vehicle_card_id ?? initialVehicle);
  // Whether the trip goes to an order of a client is chosen in the form itself (customer's
  // decision of 14.12.2026); opened from an order, the trip is in that order.
  const orders = useOrders();
  const clientOrders = (orders.data?.orders ?? []).filter((o) => !o.is_internal && o.client_id && (o.state === "open" || o.state === "ready_to_close"));
  const [chosenOrder, setChosenOrder] = useState("");
  // An order is told by its number and its client (customer's remark of 14.12.2026).
  const clientNames = useClientNames(!givenOrder && can("order.edit") && can("client.list"));
  const pickedOrder = givenOrder ?? (chosenOrder || null);
  // Where the trip starts: the location of the vehicle, or another one it is expected in by the
  // start (customer's decision of 14.12.2026). Empty — the location of the vehicle.
  const [fromId, setFromId] = useState(trip?.from.location ?? "");
  // The address of a point: the one of its location, or another one typed instead of it —
  // «A / Other», in the context of that location (§ 15.1.7).
  const [fromAddress, setFromAddress] = useState<string | null>(trip?.from.kind === "other" ? trip.from.address || trip.from.name : null);
  const [toId, setToId] = useState(trip?.to.location ?? "");
  const [toAddress, setToAddress] = useState<string | null>(trip && !trip.round_trip && trip.to.kind === "other" ? trip.to.address || trip.to.name : null);
  const [comment, setComment] = useState(trip?.to.comment ?? "");
  const mayPlan = can("delivery.create");
  const [driverId, setDriverId] = useState("");
  const [outcome, setOutcome] = useState("handed_to_client");
  const [exception, setException] = useState("");
  const record = useCommand<Record<string, unknown>, Result>(`/c/${company.public_id}/deliveries/record`);
  const [serviceId, setServiceId] = useState("");
  const [price, setPrice] = useState("");
  const zone = company.timezone ?? deviceTimeZone();
  // One who may only enter a trip that happened starts from the hour that has just passed.
  const shift = mayPlan || trip ? 3600_000 : -2 * 3600_000;
  const [start, setStart] = useState(toLocalInput(trip?.planned_start ? new Date(trip.planned_start) : new Date(Date.now() + shift), zone));
  const [end, setEnd] = useState(toLocalInput(trip?.planned_end ? new Date(trip.planned_end) : new Date(Date.now() + shift + 3600_000), zone));
  // Whether the trip is planned or has happened is told by its dates, without a switch
  // (customer's decision of 15.12.2026): the end in the past — it is entered at once as
  // completed (decision Д-1); the start in the past with the end ahead — it is planned.
  const past = Boolean(end) && end <= toLocalInput(new Date(), zone);
  const done = !trip && mayRecord && (past || !mayPlan);
  const services = useDeliveryServices(Boolean(!done && pickedOrder));
  const change = useCommand<Record<string, unknown>, Result>(`/c/${company.public_id}/deliveries/${trip?.id ?? ""}`, "PATCH");
  const create = useCommand<Record<string, unknown>, Result>(`/c/${company.public_id}/deliveries`);
  // The end follows the start (customer's remark of 17.12.2026): moved, the start takes the end
  // with it, the trip keeping its length — or the end would be left before the start.
  const moveStart = (next: string) => {
    if (next && start && end) {
      const length = Date.parse(fromLocalInput(end, zone)) - Date.parse(fromLocalInput(start, zone));
      const begins = Date.parse(fromLocalInput(next, zone));
      if (Number.isFinite(length) && Number.isFinite(begins) && length > 0) setEnd(toLocalInput(new Date(begins + length), zone));
    }
    setStart(next);
  };
  const vehicle = vehicles.data?.vehicles.find((v) => v.id === vehicleId);
  const earlier = useTrips(`vehicle_card_id=${vehicleId}`, Boolean(vehicleId && !trip));
  const usable = (locations.data?.locations ?? []).filter((l) => l.state !== "deactivated");
  // A trip that happened is entered from the location of the vehicle, without an order of a client.
  const orderId = done ? null : pickedOrder;
  // A trip that happened leaves the location the vehicle was bound to then; with operations
  // begun on the vehicle since, it could only end in that location (customer's decision of
  // 15.12.2026).
  const then = useApi<{ location_id: string | null; later: boolean }>(
    ["delivery-past-source", company.public_id, vehicleId, end],
    `/c/${company.public_id}/deliveries/past-source?vehicle_card_id=${vehicleId}&end=${encodeURIComponent(end ? fromLocalInput(end, zone) : "")}`,
    Boolean(done && vehicleId && end),
  );
  const later = done && Boolean(then.data?.later);
  const sourceId = done ? (then.data?.location_id ?? vehicle?.location_id ?? "") : fromId || vehicle?.location_id || "";
  // A delivery of an order goes from the location to an address of it, unless said otherwise.
  const targetId = later ? sourceId : toId || (givenOrder ? sourceId : "");
  const addressOf = (id: string) => usable.find((l) => l.id === id)?.address ?? "";
  const typed = (text: string | null, id: string) => (text !== null && text.trim() && text.trim() !== addressOf(id).trim() ? text.trim() : "");
  // The vehicle left by its last trip at another address of its location is taken from that
  // address, unless another one is typed (customer's remark of 16.12.2026).
  const last = (earlier.data?.deliveries ?? [])
    .filter((d) => d.state === "completed" && d.actual_end)
    .sort((x, y) => (y.actual_end ?? "").localeCompare(x.actual_end ?? ""))[0];
  const stayed =
    !done && !trip && last && !last.round_trip && last.to.kind === "other" && last.to.location === sourceId && sourceId === vehicle?.location_id
      ? last.to.address || last.to.name || null
      : null;
  const fromOther = done ? "" : typed(fromAddress ?? stayed, sourceId);
  // «B / Other» belongs to B: the trip completed, the vehicle is bound to B (§ 15.1.8,
  // customer's decision of 15.12.2026).
  const toOther = typed(toAddress, targetId);
  // From a location and back to it — there and back (§ 15.1.3).
  const round = Boolean(targetId) && targetId === sourceId && !fromOther && !toOther;
  const restricted = vehicle?.restriction?.state === "active" && vehicle.restriction.forbid_moves;
  const me = company.employment?.id;
  const placeName = (id: string | null | undefined) => locations.data?.locations.find((l) => l.id === id)?.name ?? "—";
  const ahead = Boolean(!done && vehicle?.location_id && sourceId && sourceId !== vehicle.location_id);
  const fromGiven = Boolean(sourceId);
  const toGiven = Boolean(targetId);

  async function submit(event: FormEvent) {
    event.preventDefault();
    const route = {
      ...(fromOther
        ? { from: { kind: "other", location_id: sourceId, address: fromOther } }
        : sourceId && (trip || sourceId !== vehicle?.location_id)
          ? { from: { kind: "location", location_id: sourceId } }
          : {}),
      ...(round ? { round_trip: true } : {}),
      to: round ? { kind: "location", comment } : toOther ? { kind: "other", location_id: targetId, address: toOther, comment } : { kind: "location", location_id: targetId },
      planned_start: fromLocalInput(start, zone),
      planned_end: fromLocalInput(end, zone),
    };
    if (done) {
      const recorded = await record.run({
        vehicle_card_id: vehicleId,
        ...(round ? { round_trip: true } : {}),
        to: route.to,
        driver_id: driverId,
        actual_start: route.planned_start,
        actual_end: route.planned_end,
        result: toOther ? outcome : "accepted_in_location",
        comment,
        ...(restricted && exception.trim() ? { restriction_exception_reason: exception } : {}),
      });
      if (recorded) {
        await refresh();
        await onCreated(recorded.delivery.id);
      }
      return;
    }
    if (trip) {
      const changed = await change.run({ expected_version: trip.version, ...route });
      if (changed) {
        await refresh();
        await onCreated(trip.id);
      }
      return;
    }
    const result = await create.run({
      vehicle_card_id: vehicleId,
      ...route,
      driver_id: driverId || null,
      order_id: orderId,
      service_id: orderId ? serviceId || null : null,
      price: orderId ? price.trim().replace(",", ".") || null : null,
    });
    if (result) {
      await refresh();
      await onCreated(result.delivery.id);
    }
  }

  return (
        <form className="stack trip-form" onSubmit={submit}>
          {/* Short fields, several in a line (customer's remark of 14.12.2026): the order, the
              vehicle and the driver; where from; where to; the plan. */}
          <div className={trip ? "row" : "row trip-head"}>
            {trip ? null : (
              <>
            <Field label={t("trips.vehicle")}>
              <select
                value={vehicleId}
                onChange={(e) => {
                  setVehicleId(e.target.value);
                  setFromId("");
                }}
              >
                <option value="">—</option>
                {(vehicles.data?.vehicles ?? [])
                  // A vehicle of a client is not taken for a trip (customer's decision of 15.12.2026).
                  .filter((v) => v.state === "active" && !v.storage && v.relation !== "client")
                  .map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.name}
                    </option>
                  ))}
              </select>
            </Field>
              </>
            )}
            <Field label={t(done ? "trips.actual_start" : "trips.planned_start")} hint={zoneShort(zone)} hintTitle={zone}>
              <MomentField value={start} onChange={moveStart} />
            </Field>
            <Field label={t(done ? "trips.actual_end" : "trips.planned_end")} hint={zoneShort(zone)} hintTitle={zone}>
              <MomentField value={end} onChange={setEnd} />
            </Field>
            {done && toOther ? (
              <Field label={t("trips.result")}>
                <select value={outcome} onChange={(e) => setOutcome(e.target.value)}>
                  {RESULTS.filter((r) => r !== "accepted_in_location" && r !== UNFINISHED).map((r) => (
                    <option key={r} value={r}>
                      {t(`trips.result_${r}`)}
                    </option>
                  ))}
                </select>
              </Field>
            ) : null}
          </div>
          <div className="trip-route">
          <PointFields
            label={t("trips.from_place")}
            locationId={sourceId}
            setLocationId={(id) => {
              setFromId(id);
              setFromAddress(null);
            }}
            address={fromAddress}
            setAddress={setFromAddress}
            places={usable}
            empty={!vehicle?.location_id}
            fallback={stayed}
            fixed={done}
            locked={done}
          />
          <PointFields
            label={t("trips.to")}
            locationId={targetId}
            setLocationId={(id) => {
              setToId(id);
              setToAddress(null);
            }}
            address={toAddress}
            setAddress={setToAddress}
            places={usable}
            fixed={later}
          />
          </div>
          {ahead && vehicle ? (
            <p className="muted small trip-note">{t("trips.from_ahead", { now: placeName(vehicle.location_id), place: placeName(sourceId) })}</p>
          ) : null}
          {later ? <p className="muted small trip-note">{t("trips.later_note")}</p> : null}
          {round ? <p className="muted small trip-note">{t("trips.round_note")}</p> : null}
          {done && mayPlan ? <p className="muted small trip-note">{t("trips.done_note")}</p> : null}
          {done && restricted ? (
            <div className="row">
              <div className="alert warn">{t("moves.restricted_hint")}</div>
              {can("vehicle.move_restricted_to_service") ? (
                <Field label={t("moves.restriction_exception")} hint={t("moves.restriction_exception_hint")}>
                  <input value={exception} onChange={(e) => setException(e.target.value)} />
                </Field>
              ) : null}
            </div>
          ) : null}
          {done || toOther || round ? (
            <Field label={t(round ? "trips.round_where" : "trips.comment")}>
              <input value={comment} onChange={(e) => setComment(e.target.value)} />
            </Field>
          ) : null}
          {trip ? null : (
            <div className="row trip-who">
            {done || givenOrder || !can("order.edit") ? null : (
              <Field label={t("trips.order")} info={t("trips.internal_hint")}>
                <select value={chosenOrder} onChange={(e) => setChosenOrder(e.target.value)}>
                  <option value="">{t("trips.no_order")}</option>
                  {clientOrders.map((o) => (
                    <option key={o.id} value={o.id}>
                      № {o.number}
                      {o.client_id && clientNames.get(o.client_id) ? ` · ${clientNames.get(o.client_id)}` : ""}
                    </option>
                  ))}
                </select>
              </Field>
            )}
            {done || can("delivery.assign") ? (
              <Field label={t("trips.driver")} info={done ? undefined : t("trips.driver_later")}>
                <select value={driverId} onChange={(e) => setDriverId(e.target.value)}>
                  <option value="">—</option>
                  {[...(drivers.data?.drivers ?? [])]
                    .sort((x, y) => Number(y.id === me) - Number(x.id === me))
                    .map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.id === me ? t("trips.driver_me", { name: d.name }) : d.name}
                      </option>
                    ))}
                </select>
              </Field>
            ) : null}
            </div>
          )}
          {orderId && !trip ? (
            <PriceFields
              services={services.data?.services ?? []}
              serviceId={serviceId}
              setServiceId={setServiceId}
              price={price}
              setPrice={setPrice}
            />
          ) : null}
          <ErrorMessage error={create.error ?? change.error ?? record.error} />
          <div className="actions">
            <button
              type="submit"
              disabled={
                create.pending || change.pending || record.pending || !vehicleId || !fromGiven || !toGiven || (done && !driverId)
              }
            >
              {trip ? t("common.save") : done ? t("trips.record") : t("trips.create")}
            </button>
            {onCancel ? (
              <button type="button" className="secondary" onClick={onCancel}>
                {t("common.cancel")}
              </button>
            ) : null}
          </div>
        </form>
  );
}

/** A trip: its route, plan, driver and the actions by its state (§ 15.3.9). */
export function TripPage() {
  const { id } = useParams();
  const company = useCompany();
  // A trip is shown in a window (customer's decision of 14.12.2026): its address opens the list
  // of trips with the window over it.
  return <Navigate to={companyPath(company, `${workHome(company)}?tab=trips&trip=${id ?? ""}`)} replace />;
}

const TRIP_LINK = /\/c\/[^/]+\/trips\/([0-9a-f-]{36})$/;

/** Around the pages of a company: a link to a trip, wherever it stands — an order, the schedule,
 * a task, the search — opens the trip in a window over the page it is pressed on, and the page
 * is not left (customer's decision of 14.12.2026). A link opened in a new tab works as before. */
export function TripWindows({ children }: { children: ReactNode }) {
  const [trip, setTrip] = useState<string | null>(null);
  const [start, setStart] = useState<TripStart | undefined>(undefined);
  const { pathname } = useLocation();
  // A link inside the window leads to another page: the window does not follow.
  const [openedOn, setOpenedOn] = useState(pathname);
  const shown = trip && openedOn === pathname ? trip : null;
  // On the page instead, where the user has set so: the link is then left alone.
  const inWindow = useCardsInWindow();
  const openTrip = useCallback(
    (id: string, at?: TripStart) => {
      setTrip(id);
      setStart(at);
      setOpenedOn(pathname);
    },
    [pathname],
  );
  return (
    <OpenTrip.Provider value={openTrip}>
    <div
      className="trip-windows"
      onClickCapture={(event) => {
        if (!inWindow) return;
        if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        const link = (event.target as HTMLElement).closest?.("a[href]");
        if (!link || link.getAttribute("target")) return;
        const found = TRIP_LINK.exec(new URL((link as HTMLAnchorElement).href).pathname);
        if (!found?.[1]) return;
        event.preventDefault();
        event.stopPropagation();
        openTrip(found[1]);
      }}
    >
      {children}
      {shown ? <TripCard key={`${shown} ${start ?? ""}`} id={shown} start={start} onClose={() => setTrip(null)} /> : null}
    </div>
    </OpenTrip.Provider>
  );
}

/** What is known of a trip: the vehicle, the route, the order, the plan, the driver and how it
 * went — the same in its window and on its page. */
function TripFacts({ d, zone }: { d: Delivery; zone: string }) {
  const { t, i18n } = useTranslation();
  const company = useCompany();
  const can = useCan();
  const locations = useLocations();
  const when = (value: string | null) => formatMoment(value, zone, i18n.language);
  return (
    <Card>
      <dl className="facts">
        <dt>{t("trips.vehicle")}</dt>
        <dd>
          <Link to={companyPath(company, `/vehicles/${d.vehicle_card_id}`)}>{d.vehicle_name ?? t("trips.vehicle")}</Link>
        </dd>
        <dt>{t("trips.route")}</dt>
        <dd>
          {routeText(d, locations.data?.locations, t)}
          {d.to.comment && !d.round_trip ? <div className="muted small">{d.to.comment}</div> : null}
        </dd>
        {can("order.view") ? (
          <>
            <dt>{t("trips.order")}</dt>
            <dd>
              <Link to={companyPath(company, `/orders/${d.order_id}`)}>№ {d.order_number}</Link>
              {d.is_internal ? ` · ${t("orders.internal_order")}` : ""}
            </dd>
          </>
        ) : null}
        {/* The driver stands above the plan, so that the plan and the actual times are
            neighbours (customer's remark of 17.12.2026). */}
        <dt>{t("trips.driver")}</dt>
        <dd>{d.driver_name ?? t("trips.no_driver")}</dd>
        <dt>{t("trips.plan")}</dt>
        <dd>{d.planned_start ? `${when(d.planned_start)} — ${when(d.planned_end)}` : "—"}</dd>
        {d.actual_start ? (
          <>
            <dt>{t("trips.actual")}</dt>
            <dd>
              {when(d.actual_start)} — {d.actual_end ? when(d.actual_end) : "…"}
            </dd>
          </>
        ) : null}
        {d.result ? (
          <>
            <dt>{t("trips.result")}</dt>
            <dd>
              {t(`trips.result_${d.result}`)}
              {d.result_comment ? ` · ${d.result_comment}` : ""}
            </dd>
          </>
        ) : null}
        {d.end_reason ? (
          <>
            <dt>{t("trips.reason")}</dt>
            <dd>{d.end_reason}</dd>
          </>
        ) : null}
      </dl>
      {(d.driver_overlaps ?? []).length ? (
        <p className="alert warn">
          {t("trips.overlaps", { numbers: (d.driver_overlaps ?? []).map((o) => `№ ${o.number}`).join(", ") })}
        </p>
      ) : null}
    </Card>
  );
}

/** The journal of a trip: who created, started, finished and changed it and when. It is a tab
 * of the window of the trip for one who may see the history of changes (customer's decisions of
 * 16.12.2026). */
function TripJournal({ id, zone }: { id: string; zone: string }) {
  const company = useCompany();
  const history = useApi<{ history: JournalEntry[] }>(["delivery-history", company.public_id, id], `/c/${company.public_id}/deliveries/${id}/history`);
  return (
    // Only the history itself scrolls: the names of its columns stand still, as the title of the
    // window does (customer's remark of 17.12.2026).
    <div className="table-scroll trip-scroll trip-journal">
      {history.isLoading ? <Loading /> : null}
      <ErrorMessage error={history.error instanceof ApiError ? history.error : null} />
      {/* The last change stands first, the creation — at the bottom: the server gives every
          history so (customer's decision of 17.12.2026). */}
      <JournalTable entries={history.data?.history ?? []} timeZone={zone} />
    </div>
  );
}

type TripTab = "trip" | "history";

/** The trip in a window over the page it is opened on (customer's remarks of 14.12.2026). What
 * is not the daily work with it stands on tabs of the same window, shown in place of the trip:
 * the correction of a finished trip — for one who may correct, the history of changes — for one
 * who may see it (customer's decision of 16.12.2026; there is no page of a trip). */
function TripCard({ id, start, onClose }: { id: string | undefined; start?: TripStart; onClose: () => void }) {
  const { t } = useTranslation();
  const company = useCompany();
  const can = useCan();
  const query = useApi<Result>(["delivery", company.public_id, id], `/c/${company.public_id}/deliveries/${id}`, Boolean(id));
  const d = query.data?.delivery;
  const zone = company.timezone ?? deviceTimeZone();
  const own = Boolean(d && d.driver_id !== null && d.driver_id === company.employment?.id);
  const missing = query.isLoading ? <Loading /> : <ErrorMessage error={query.error instanceof ApiError ? query.error : null} />;
  // A planned trip is changed in the same window by one who may (customer's remark of
  // 14.12.2026): its route and plan (§ 23.6.6). A small button at the right of the state starts
  // it; while it goes on, the tab of the trip is the tab of the editing, and saving or
  // cancelling brings the trip back (customer's decision of 16.12.2026).
  // A completed trip is edited the same way — what was its tab «Correction»: the actual times
  // and the result, with a reason, and its annulment (customer's remark of 16.12.2026).
  const mayPlan = Boolean(d && d.state === "planned" && can("delivery.edit"));
  const mayCorrect = Boolean(d && d.state === "completed" && can("delivery.correct"));
  // A trip in transit is edited too: its actual start, its driver, where it goes and its planned
  // end (customer's decision of 17.12.2026).
  const mayRevise = Boolean(d && d.state === "in_transit" && can("delivery.edit"));
  const mayEdit = mayPlan || mayCorrect || mayRevise;
  const [wantsEdit, setWantsEdit] = useState(start === "edit");
  const editing = wantsEdit && mayEdit;
  const [tab, setTab] = useState<TripTab>("trip");
  // The history is not a tab but a sign at the right of the state; the button of the editing
  // stands beside the tab of the trip, which it turns into the tab of the editing (customer's
  // decision of 17.12.2026).
  const mayHistory = can("history.view");
  const shown: TripTab = tab === "history" && mayHistory ? "history" : "trip";
  // The one tab names what is shown: the trip, its editing or its history. With the history
  // open, its sign gives place to the way back to the trip, and the editing is not offered
  // (customer's remark of 17.12.2026).
  const tabs: [TripTab, string][] = [[shown, shown === "history" ? t("trips.history") : editing ? t("trips.tab_edit") : t("trips.tab_trip")]];
  return (
    <Modal
      wide
      title={d ? t("trips.title", { number: d.number }) : t("nav.trips")}
      onClose={onClose}
      // The state stands at the right of the title, not under it (customer's remark of 16.12.2026).
      beside={
        d ? (
          <>
            <span className={`badge ${FINAL.includes(d.state) ? "" : "warn"}`}>{t(`trips.state_${d.state}`)}</span>
            {mayHistory && shown === "history" ? (
              <button type="button" className="icon-button head-icon" title={t("trips.back_to_trip")} aria-label={t("trips.back_to_trip")} onClick={() => setTab("trip")}>
                <Icon name="undo" size={16} />
              </button>
            ) : mayHistory ? (
              <button type="button" className="icon-button head-icon" title={t("trips.history")} aria-label={t("trips.history")} onClick={() => setTab("history")}>
                <Icon name="clock" size={16} />
              </button>
            ) : null}
          </>
        ) : undefined
      }
    >
      {d ? (
        <>
          <div className="tabs-bar">
            <FilterTabs items={tabs} value={shown} onChange={setTab} />
            {mayEdit && !editing && shown === "trip" ? (
              <div className="tabs-after">
                <button
                  type="button"
                  className="head-action"
                  onClick={() => {
                    setWantsEdit(true);
                    setTab("trip");
                  }}
                >
                  {t("trips.edit_button")}
                </button>
              </div>
            ) : null}
          </div>
          {/* The title, the state and the tab stand still; what is under them scrolls (customer's
              remark of 17.12.2026). */}
          {shown === "trip" && editing && mayCorrect ? (
            <div className="trip-window trip-scroll">
              <div className="trip-wide">
                <Corrections key={d.version} d={d} zone={zone} onDone={() => setWantsEdit(false)} />
              </div>
              {/* An expense of a finished trip is added only while the trip is edited (customer's
                  remark of 17.12.2026). */}
              {d.expenses !== undefined ? (
                <div className="trip-wide">
                  <TripExpenses d={d} mayAdd />
                </div>
              ) : null}
            </div>
          ) : shown === "trip" && editing && mayRevise ? (
            <div className="trip-window trip-scroll">
              <div className="trip-wide">
                <RunningEdit key={d.version} d={d} zone={zone} onDone={() => setWantsEdit(false)} />
              </div>
            </div>
          ) : shown === "trip" && editing ? (
            <div className="trip-scroll">
              <NewTripForm
                key={d.version}
                orderId={d.is_internal ? null : d.order_id}
                trip={d}
                onCreated={() => setWantsEdit(false)}
                onCancel={() => setWantsEdit(false)}
              />
            </div>
          ) : shown === "history" ? (
            <TripJournal id={d.id} zone={zone} />
          ) : (
            <div className="trip-window trip-scroll">{body(d)}</div>
          )}
        </>
      ) : (
        missing
      )}
    </Modal>
  );

  function body(d: Delivery) {
    return (
      <>
        <TripFacts d={d} zone={zone} />
        {!d.is_internal && d.price !== undefined ? <TripPrice d={d} /> : null}
        {/* A trip that is over takes no new expense here: a finished one — only while it is
            edited, a cancelled or annulled one — not at all (customer's remark of 17.12.2026). */}
        {d.expenses !== undefined ? <TripExpenses d={d} mayAdd={d.state === "planned" || d.state === "in_transit"} /> : null}
        {d.state === "planned" ? <PlannedActions d={d} own={own} zone={zone} cancelNow={start === "cancel"} /> : null}
        {/* No documents by a template and no tasks in a trip (customer's decision of 14.12.2026;
            the tasks may come back later). */}
        {d.state === "in_transit" ? <RunningActions d={d} own={own} zone={zone} endNow={start === "finish"} /> : null}
        {d.state === "completed" && can("delivery.correct") ? <CompletedActions d={d} annulNow={start === "annul"} /> : null}
      </>
    );
  }
}

function PlannedActions({ d, own, zone, cancelNow }: { d: Delivery; own: boolean; zone: string; cancelNow: boolean }) {
  const { t } = useTranslation();
  const company = useCompany();
  const can = useCan();
  const refresh = useRefresh();
  const drivers = useDrivers(can("delivery.assign"));
  const orders = useOrders();
  const [driverId, setDriverId] = useState(d.driver_id ?? "");
  const [at, setAt] = useState(toLocalInput(new Date(), zone));
  const [reason, setReason] = useState("");
  const [orderId, setOrderId] = useState("");
  const base = `/c/${company.public_id}/deliveries/${d.id}`;
  const assign = useCommand<Record<string, unknown>, Result>(`${base}/assign`);
  const take = useCommand<Record<string, unknown>, Result>(`${base}/take`);
  const start = useCommand<Record<string, unknown>, Result>(`${base}/start`);
  const cancel = useCommand<Record<string, unknown>, Result>(`${base}/cancel`);
  const attach = useCommand<Record<string, unknown>, Result>(`${base}/attach`);
  const run = (command: typeof assign, body: Record<string, unknown>) =>
    void command.run({ expected_version: d.version, ...body }).then((r) => (r ? refresh() : undefined));
  const clientOrders = (orders.data?.orders ?? []).filter((o) => !o.is_internal && o.client_id && (o.state === "open" || o.state === "ready_to_close"));
  // The only position of its order: the order is offered to be cancelled with it (decision of
  // 16–17.11.2026).
  const offer = useOrderOffer(d.order_id, [d.id]);
  const [orderLeft, setOrderLeft] = useState(false);
  const [cancelling, setCancelling] = useState(cancelNow);
  const me = company.employment?.id;
  async function cancelTrip() {
    if (!(await cancel.run({ expected_version: d.version, reason }))) return;
    if (offer.wanted && !(await offer.cancel(reason))) {
      setOrderLeft(true);
      return;
    }
    await refresh();
  }
  if (orderLeft) {
    return (
      <Card title={t("trips.cancel")}>
        <OrderLeft offer={offer} onClose={() => void refresh()} />
      </Card>
    );
  }
  return (
    <>
      {can("delivery.assign") ? (
        <Card title={t("trips.assign")}>
          <div className="row">
            <Field label={t("trips.driver")}>
              <select value={driverId} onChange={(e) => setDriverId(e.target.value)}>
                <option value="">—</option>
                {/* The employee is offered first (customer's remark of 14.12.2026). */}
                {[...(drivers.data?.drivers ?? [])]
                  .sort((x, y) => Number(y.id === me) - Number(x.id === me))
                  .map((x) => (
                    <option key={x.id} value={x.id}>
                      {x.id === me ? t("trips.driver_me", { name: x.name }) : x.name}
                    </option>
                  ))}
              </select>
            </Field>
            <div className="actions">
              <button type="button" className="secondary" disabled={assign.pending} onClick={() => run(assign, { driver_id: driverId || null })}>
                {t("common.save")}
              </button>
            </div>
          </div>
          <ErrorMessage error={assign.error} />
        </Card>
      ) : null}
      {/* One who assigns drivers chooses oneself in the list; «Take» is for one who may only
          take a free trip. */}
      {!d.driver_id && can("delivery.take") && !can("delivery.assign") ? (
        <div className="actions">
          <button type="button" disabled={take.pending} onClick={() => run(take, {})}>
            {t("trips.take")}
          </button>
          <ErrorMessage error={take.error} />
        </div>
      ) : null}
      {d.driver_id && (own || can("delivery.start")) ? (
        <Card title={t("trips.start")}>
          <div className="row">
            <Field label={t("trips.actual_start")} hint={zoneShort(zone)} hintTitle={zone}>
              <MomentField value={at} onChange={setAt} />
            </Field>
            <div className="actions">
              <button type="button" disabled={start.pending} onClick={() => run(start, { actual_start: fromLocalInput(at, zone) })}>
                {t("trips.start_button")}
              </button>
            </div>
          </div>
          <ErrorMessage error={start.error} />
        </Card>
      ) : null}
      {d.is_internal && can("delivery.edit") && can("order.edit") ? (
        <Card title={t("trips.attach")}>
          <div className="row">
            <Field label={t("trips.order")}>
              <select value={orderId} onChange={(e) => setOrderId(e.target.value)}>
                <option value="">—</option>
                {clientOrders.map((o) => (
                  <option key={o.id} value={o.id}>
                    № {o.number}
                  </option>
                ))}
              </select>
            </Field>
            <div className="actions">
              <button type="button" className="secondary" disabled={attach.pending || !orderId} onClick={() => run(attach, { order_id: orderId })}>
                {t("trips.attach_button")}
              </button>
            </div>
          </div>
          <ErrorMessage error={attach.error} />
        </Card>
      ) : null}
      {/* The cancellation is a button; pressed, it asks for the reason and the confirmation
          (customer's remark of 14.12.2026). */}
      {can("delivery.cancel") && !cancelling ? (
        <div className="actions">
          <button type="button" className="secondary danger-text" onClick={() => setCancelling(true)}>
            {t("trips.cancel_trip")}
          </button>
        </div>
      ) : null}
      {can("delivery.cancel") && cancelling ? (
        <Card title={t("trips.cancel")}>
          <div className="row">
            <Field label={t("trips.reason")}>
              <input autoFocus value={reason} onChange={(e) => setReason(e.target.value)} />
            </Field>
            <TickCross
              confirm={t("common.confirm")}
              cancel={t("common.cancel")}
              disabled={cancel.pending || offer.pending || !reason.trim()}
              onConfirm={() => void cancelTrip()}
              onCancel={() => setCancelling(false)}
            />
          </div>
          <OrderOffer offer={offer} />
          <ErrorMessage error={cancel.error} />
        </Card>
      ) : null}
    </>
  );
}

/** A running trip is ended by one button; pressed, it asks when and how it ended. A route that
 * was not finished is one of the results, explained by its comment (customer's remarks of
 * 16.12.2026). */
function RunningActions({ d, own, zone, endNow }: { d: Delivery; own: boolean; zone: string; endNow: boolean }) {
  const { t } = useTranslation();
  const company = useCompany();
  const can = useCan();
  const refresh = useRefresh();
  const [ending, setEnding] = useState(endNow);
  const [at, setAt] = useState(toLocalInput(new Date(), zone));
  const [result, setResult] = useState<string>(d.to.kind === "location" ? "accepted_in_location" : "handed_to_client");
  const [comment, setComment] = useState("");
  const base = `/c/${company.public_id}/deliveries/${d.id}`;
  const finish = useCommand<Record<string, unknown>, Result>(`${base}/finish`);
  if (!(own || can("delivery.finish"))) return null;
  if (!ending) {
    return (
      <div className="actions trip-wide">
        <button type="button" onClick={() => setEnding(true)}>
          {t("trips.finish")}
        </button>
      </div>
    );
  }
  const needed = (result === UNFINISHED || result === "other") && !comment.trim();
  return (
    <div className="trip-wide">
      <Card title={t("trips.finish")}>
        <div className="row trip-end">
          <Field label={t("trips.actual_end")} hint={zoneShort(zone)} hintTitle={zone}>
            <MomentField value={at} onChange={setAt} />
          </Field>
          <Field label={t("trips.result")}>
            <select value={result} onChange={(e) => setResult(e.target.value)}>
              {resultsFor(d).map((r) => (
                <option key={r} value={r}>
                  {t(`trips.result_${r}`)}
                </option>
              ))}
            </select>
          </Field>
          <Field label={t("trips.comment")}>
            <input value={comment} onChange={(e) => setComment(e.target.value)} />
          </Field>
          <div className="actions">
            <button
              type="button"
              disabled={finish.pending || needed}
              onClick={() =>
                void finish
                  .run({ expected_version: d.version, actual_end: fromLocalInput(at, zone), result, comment })
                  .then((r) => (r ? refresh() : undefined))
              }
            >
              {t("trips.finish_button")}
            </button>
            <IconButton icon="close" label={t("common.cancel")} onClick={() => setEnding(false)} />
          </div>
        </div>
        <ErrorMessage error={finish.error} />
      </Card>
    </div>
  );
}

/** A finished move is corrected or annulled with a reason while nothing began after it; the
 * linked charge is shown for checking (§ 15.3.4–15.3.5; decision Д-11). */
/** What began on the vehicle after a completed trip: it stands in the way of its correction and
 * of its annulment (§ 15.3.4). */
/** A trip in transit put right (customer's decision of 17.12.2026): the actual start, the planned
 * end, the driver and where it goes. Only what was touched is sent. */
function RunningEdit({ d, zone, onDone }: { d: Delivery; zone: string; onDone: () => void }) {
  const { t } = useTranslation();
  const company = useCompany();
  const can = useCan();
  const refresh = useRefresh();
  const locations = useLocations();
  const mayAssign = can("delivery.assign");
  const drivers = useDrivers(mayAssign);
  const startWas = d.actual_start ? toLocalInput(new Date(d.actual_start), zone) : "";
  const endWas = d.planned_end ? toLocalInput(new Date(d.planned_end), zone) : "";
  const [start, setStart] = useState(startWas);
  const [end, setEnd] = useState(endWas);
  const [driverId, setDriverId] = useState(d.driver_id ?? "");
  const [toId, setToId] = useState(d.to.location ?? "");
  const [toAddress, setToAddress] = useState<string | null>(!d.round_trip && d.to.kind === "other" ? d.to.address || d.to.name : null);
  const [comment, setComment] = useState(d.to.comment ?? "");
  const [rerouted, setRerouted] = useState(false);
  const usable = (locations.data?.locations ?? []).filter((l) => l.state !== "deactivated" || l.id === d.to.location);
  const place = usable.find((l) => l.id === toId);
  const toOther = toAddress !== null && toAddress.trim() && toAddress.trim() !== (place?.address ?? "").trim() ? toAddress.trim() : "";
  // From a location and back to it — there and back (§ 15.1.3).
  const round = Boolean(toId) && toId === d.from.location && d.from.kind === "location" && !toOther;
  const body: Record<string, unknown> = {
    ...(start && start !== startWas ? { actual_start: fromLocalInput(start, zone) } : {}),
    ...(end && end !== endWas ? { planned_end: fromLocalInput(end, zone) } : {}),
    ...(driverId && driverId !== d.driver_id ? { driver_id: driverId } : {}),
    ...(rerouted && toId
      ? {
          ...(round ? { round_trip: true } : {}),
          to: round ? { kind: "location", comment } : toOther ? { kind: "other", location_id: toId, address: toOther, comment } : { kind: "location", location_id: toId },
        }
      : {}),
  };
  const revise = useCommand<Record<string, unknown>, Result>(`/c/${company.public_id}/deliveries/${d.id}/revise`);
  const me = company.employment?.id;
  return (
    <Card>
      <div className="row">
        <Field label={t("trips.actual_start")} hint={zoneShort(zone)} hintTitle={zone}>
          <MomentField value={start} onChange={setStart} />
        </Field>
        {d.planned_end ? (
          <Field label={t("trips.planned_end")} hint={zoneShort(zone)} hintTitle={zone}>
            <MomentField value={end} onChange={setEnd} />
          </Field>
        ) : null}
        {mayAssign ? (
          <Field label={t("trips.driver")}>
            <select value={driverId} onChange={(e) => setDriverId(e.target.value)}>
              {[...(drivers.data?.drivers ?? [])]
                .sort((x, y) => Number(y.id === me) - Number(x.id === me))
                .map((one) => (
                  <option key={one.id} value={one.id}>
                    {one.id === me ? t("trips.driver_me", { name: one.name }) : one.name}
                  </option>
                ))}
            </select>
          </Field>
        ) : null}
      </div>
      <div className="trip-route">
        <PointFields
          label={t("trips.to")}
          locationId={toId}
          setLocationId={(id) => {
            setToId(id);
            setToAddress(null);
            setRerouted(true);
          }}
          address={toAddress}
          setAddress={(text) => {
            setToAddress(text);
            setRerouted(true);
          }}
          places={usable}
          empty={false}
        />
      </div>
      {round ? <p className="muted small trip-note">{t("trips.round_note")}</p> : null}
      <div className="row">
        {toOther || round ? (
          <Field label={t(round ? "trips.round_where" : "trips.comment")}>
            <input
              value={comment}
              onChange={(e) => {
                setComment(e.target.value);
                setRerouted(true);
              }}
            />
          </Field>
        ) : null}
        <div className="actions">
          <button
            type="button"
            disabled={revise.pending || !Object.keys(body).length}
            onClick={() =>
              void revise.run({ expected_version: d.version, ...body }).then((r) => {
                if (r) {
                  onDone();
                  return refresh();
                }
                return undefined;
              })
            }
          >
            {t("common.save")}
          </button>
          <button type="button" className="secondary" onClick={onDone}>
            {t("common.cancel")}
          </button>
        </div>
      </div>
      <ErrorMessage error={revise.error} />
    </Card>
  );
}

function LaterOperations({ d }: { d: Delivery }) {
  const { t } = useTranslation();
  const later = d.later_operations ?? [];
  if (!later.length) return null;
  return (
    <p className="alert warn">
      {t("trips.later_operations")}{" "}
      {later.map((o) => (
        <span key={o.id} style={{ marginRight: 8 }}>
          {o.kind === "rental" ? t("orders.line_rental") : o.kind === "service" ? t("orders.line_service_work") : t("orders.line_delivery")}
          {o.number ? ` № ${o.number}` : ""}
        </span>
      ))}
    </p>
  );
}

/** A completed trip entered by mistake is annulled: a button under the trip, as the cancellation
 * of a planned one — pressed, it asks for the reason and the confirmation. It is apart from the
 * editing (customer's remark of 16.12.2026). */
function CompletedActions({ d, annulNow }: { d: Delivery; annulNow: boolean }) {
  const { t } = useTranslation();
  const company = useCompany();
  const refresh = useRefresh();
  const [asking, setAsking] = useState(annulNow);
  const [reason, setReason] = useState("");
  const annul = useCommand<Record<string, unknown>, Result>(`/c/${company.public_id}/deliveries/${d.id}/annul`);
  if (!asking) {
    return (
      // At the right, under the trip, and red: apart from what is done with the trip every day
      // (customer's remark of 17.12.2026).
      <div className="actions end trip-wide">
        <button type="button" className="danger" onClick={() => setAsking(true)}>
          {t("trips.annul_button")}
        </button>
      </div>
    );
  }
  return (
    <div className="trip-wide">
      <Card title={t("trips.annul")}>
        <LaterOperations d={d} />
        <div className="row">
          <Field label={t("trips.reason")} info={t("trips.annul_hint")}>
            <input autoFocus value={reason} onChange={(e) => setReason(e.target.value)} />
          </Field>
          <TickCross
            confirm={t("common.confirm")}
            cancel={t("common.cancel")}
            disabled={annul.pending || !reason.trim()}
            onConfirm={() => void annul.run({ expected_version: d.version, reason }).then((r) => (r ? refresh() : undefined))}
            onCancel={() => setAsking(false)}
          />
        </div>
        <ErrorMessage error={annul.error} />
      </Card>
    </div>
  );
}

function Corrections({ d, zone, onDone }: { d: Delivery; zone: string; onDone: () => void }) {
  const { t } = useTranslation();
  const company = useCompany();
  const refresh = useRefresh();
  const startWas = d.actual_start ? toLocalInput(new Date(d.actual_start), zone) : "";
  const endWas = d.actual_end ? toLocalInput(new Date(d.actual_end), zone) : "";
  const [start, setStart] = useState(startWas);
  const [end, setEnd] = useState(endWas);
  const [result, setResult] = useState(d.result ?? "");
  const [comment, setComment] = useState(d.result_comment);
  const [reason, setReason] = useState("");
  // A field shows a time to the minute: a time that was not touched is sent as it was, or its
  // seconds would be cut off and written to the history as a change.
  const moment = (typed: string, was: string, kept: string | null) => (typed === was ? kept : typed ? fromLocalInput(typed, zone) : null);
  const base = `/c/${company.public_id}/deliveries/${d.id}`;
  const correct = useCommand<Record<string, unknown>, Result>(`${base}/correct`);
  const run = (command: typeof correct, body: Record<string, unknown>) =>
    void command.run({ expected_version: d.version, reason, ...body }).then((r) => {
      if (r) {
        setReason("");
        // Saved, the window is back on the trip.
        onDone();
        return refresh();
      }
      return undefined;
    });
  return (
    <Card>
      <LaterOperations d={d} />
      {d.charged !== undefined && d.charged !== null ? <p className="small">{t("trips.charged", { amount: Number(d.charged), currency: d.currency ?? "" })}</p> : null}
      <div className="row">
        <Field label={t("trips.actual_start")} hint={zoneShort(zone)} hintTitle={zone}>
          <MomentField value={start} onChange={setStart} />
        </Field>
        <Field label={t("trips.actual_end")} hint={zoneShort(zone)} hintTitle={zone}>
          <MomentField value={end} onChange={setEnd} />
        </Field>
        <Field label={t("trips.result")}>
          <select value={result} onChange={(e) => setResult(e.target.value)}>
            {resultsFor(d).map((r) => (
              <option key={r} value={r}>
                {t(`trips.result_${r}`)}
              </option>
            ))}
          </select>
        </Field>
        <Field label={t("trips.comment")}>
          <input value={comment} onChange={(e) => setComment(e.target.value)} />
        </Field>
      </div>
      <div className="row">
        {/* Named by what it is the reason of (customer's remark of 16.12.2026). */}
        <Field label={t("trips.correction_reason")} info={t("trips.correction_reason_hint")}>
          <input value={reason} onChange={(e) => setReason(e.target.value)} />
        </Field>
        <div className="actions">
          <button
            type="button"
            disabled={correct.pending || !reason.trim()}
            onClick={() =>
              run(correct, {
                actual_start: moment(start, startWas, d.actual_start),
                actual_end: moment(end, endWas, d.actual_end),
                result,
                comment,
              })
            }
          >
            {t("common.save")}
          </button>
          <button type="button" className="secondary" onClick={onDone}>
            {t("common.cancel")}
          </button>
        </div>
      </div>
      <ErrorMessage error={correct.error} />
    </Card>
  );
}
