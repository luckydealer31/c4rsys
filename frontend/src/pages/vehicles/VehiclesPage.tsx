import { useQueryClient } from "@tanstack/react-query";
import { createContext, useCallback, useContext, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Link, Navigate, useLocation, useNavigate, useSearchParams } from "react-router";

import { useApi } from "../../api/queries";
import type { RentalSummary, Vehicle } from "../../api/types";
import { useCommand } from "../../api/useCommand";
import { CardFrame, OpenPageLink, useCardFrame, useCardId, useCardParams } from "../../components/cardFrame";
import { LinkWindows } from "../../components/CardWindow";
import { Card, CopyId, ErrorMessage, Field, IconButton, Info, Loading, Modal, Switch } from "../../components/ui";
import { VehicleTypeIcon } from "../../components/VehicleTypeIcon";
import { companyPath, useCan, useCompany } from "../../layout/CompanyShell";
import { CompanyTabs, workHome } from "../../layout/CompanyTabs";
import { SectionTabs } from "../../layout/SectionTabs";
import { VehicleInspectionsSplit, VehicleRentalsSplit } from "./VehiclePeek";
import { VehicleTariffTerms } from "./VehicleTariffTerms";
import { useFirstTab } from "../../layout/tabOrder";
import { useLocations } from "../settings/LocationsPage";
import { useColumns } from "../../components/columns";
import { useKept } from "../../components/kept";
import { FleetHeads, fleetRows, OwnerCell, SpecCells, SpecCols, specsOf, isNarrowed, modelOf, NO_LOOK, type FleetLook } from "./fleetColumns";
import { VehicleFinance } from "./VehicleFinance";
import { VehicleJournal } from "./VehicleJournal";
import { DueMark, DueSwitch } from "../service/DueMark";
import { dueByVehicle } from "../service/groups";
import { useMaintenanceDue } from "../service/hooks";
import { VehicleService } from "../service/VehicleService";
import { VehicleParts } from "../warehouse/Reserves";
import { OwnerRequestCard } from "./OwnerRequestCard";
import { VehicleDocumentsList, VehicleDocumentsSettings } from "./VehicleDocuments";
import { DraftsPanel } from "../inspections/OfflineDrafts";
import { VehiclePhotos } from "./VehiclePhotos";
import { RowTags, TagsHead, TagsLine, useTagsOf } from "../tags/Tags";
import { useScope } from "../../offline/hooks";
import { VehicleMoves } from "./VehicleMoves";
import { newPath } from "../inspections/paths";
import { useMayRecord } from "../trips/TripsPage";
import { VehicleDamagesCard } from "../inspections/Blocks";
import {
  ConflictsCard,
  DuplicatesHistory,
  MergeCard,
  MergesCard,
  OperationalDisputeBanner,
  OwnerDataBanner,
  PendingMergeBanner,
  ProposalsCard,
} from "./VehicleIdentity";
import {
  DisclosureCard,
  DisposeCard,
  GlobalDocumentsCard,
  GlobalDocumentsList,
  HistoryCard,
  OdometerCard,
  RelationCard,
  RestrictionCard,
  MistakeCard,
  useWhen,
  ReversalCard,
  SaleOfferCard,
} from "./VehicleLifecycle";
import { SectionSearch } from "../search/SearchPage";

// Only operational contexts are switched for a vehicle — rental now (decision of 24.10.2026):
// service is implied, the warehouse is reached by a transfer of an own vehicle (§ 8.1.5).
const USAGE_CONTEXTS = ["rental"] as const;

export function useVehicles(enabled = true) {
  const company = useCompany();
  return useApi<{ vehicles: Vehicle[] }>(["vehicles", company.public_id], `/c/${company.public_id}/vehicles`, enabled);
}

export function useRentals(enabled = true) {
  const company = useCompany();
  return useApi<{ rentals: RentalSummary[] }>(
    ["rentals", company.public_id],
    `/c/${company.public_id}/rentals`,
    enabled,
  );
}

type CardTab = "main" | "service" | "finance" | "history" | "settings";
// What happened to a vehicle is one tab with tabs under it: rentals, moves, inspections,
// ownership and the journal of changes (customer's decision of 02.01.2027, instead of the
// tabs of their own of 24.11.2026).
type HistoryPart = "rentals" | "moves" | "inspections" | "ownership" | "changes";
const HISTORY_PARTS: HistoryPart[] = ["rentals", "moves", "inspections", "ownership", "changes"];
// The settings of the card are split into tabs under the tab (customer's decision of 24.11.2026).
type SettingsPart = "general" | "tariffs" | "documents" | "access" | "card";
const SETTINGS_PARTS: SettingsPart[] = ["general", "tariffs", "documents", "access", "card"];

/** Garage (§ 8.7.2; customer's decisions of 24.10.2026 and 11.11.2026). Own and managed vehicles
 * are one list, grouped by location, with the switches «own» / «managed»; the schedule is the
 * second view of the same vehicles with the same switches. The list is switched between the
 * fleet and the client vehicles, which are shown alone, without locations and without the
 * switches of the fleet; the schedule has no client vehicles.
 * The actions of the section stand in a column on the right. */
type Relation = "own" | "managed" | "client";
type View = "list" | "client" | "archive";
// Any right of the kind opens the view, as the items of the menu did before.
const FLEET: ("own" | "managed")[] = ["own", "managed"];

/** The card of a vehicle in the path of a link. */
const VEHICLE_CARD = /\/vehicles\/([0-9a-f]{8}-[0-9a-f-]{27})$/;

const WindowPlace = createContext<ReactNode>(null);

/** A link to a vehicle, wherever it stands — the garage, the park of the rental, the schedule,
 * an order, a trip, a service operation, the window of another card — opens the card of the
 * vehicle in a window over what it is pressed on; the sign in the corner of the window leads to
 * the page of the card. On a phone the link leads to the page (customer's remarks of
 * 02.01.2027). It stands around the whole company; its window is drawn at `VehicleWindowPlace`. */
export function VehicleWindows({ children }: { children: ReactNode }) {
  return (
    <LinkWindows
      place={WindowPlace}
      pattern={VEHICLE_CARD}
      render={(id, onClose, _start, asked) => <VehicleWindow key={id} id={id} asked={asked} onClose={onClose} />}
    >
      {children}
    </LinkWindows>
  );
}

/** Where the window of a vehicle is drawn: inside the listeners of the other windows, so that a
 * rental, a trip or an order named in the card opens its own window. */
export function VehicleWindowPlace() {
  return useContext(WindowPlace);
}

export function VehiclesPage() {
  return <VehiclesList />;
}

function VehicleWindow({ id, asked, onClose }: { id: string; asked: string; onClose: () => void }) {
  const { t } = useTranslation();
  const company = useCompany();
  const navigate = useNavigate();
  const open = useCallback((path: string) => void navigate(path), [navigate]);
  return (
    <Modal wide quietTitle title={t("vehicles.window_title")} onClose={onClose}>
      <div className="card-in-window vehicle-in-window" data-testid="vehicle-window">
        <CardFrame id={id} asked={asked} open={open} close={onClose} page={companyPath(company, `/vehicles/${id}`)}>
          <VehiclePage />
        </CardFrame>
      </div>
    </Modal>
  );
}

function VehiclesList() {
  const { t } = useTranslation();
  const company = useCompany();
  const can = useCan();
  const [params, setParams] = useSearchParams();
  const scope = useScope();
  // The order and the choice of the columns, opened by their headings (customer's decisions of
  // 07.12.2026, instead of the search of the section).
  // What the list is narrowed by — the columns, the tags and the kinds of vehicles — is kept
  // for the user (customer's decisions of 08.12.2026).
  const cols = useColumns("garage");
  const [kept, keep] = useKept<{ look: FleetLook; tags: string[]; kinds: string[]; due: boolean }>(`garage:${company.public_id}`, {
    look: NO_LOOK,
    tags: [],
    kinds: [...FLEET],
    due: false,
  });
  const look = { ...NO_LOOK, ...kept.look, specs: kept.look.specs ?? {} };
  const setLook = (next: FleetLook) => keep({ look: next });
  const tagIds = kept.tags;
  const setTagIds = (next: string[]) => keep({ tags: next });
  const when = useWhen();
  const all = useVehicles();
  // § 21.3.1: the list a block of the company overview is counted from.
  const only = ["unavailable", "identifier_conflict"].includes(params.get("only") ?? "") ? (params.get("only") ?? "") : "";
  const filtered = useApi<{ vehicles: Vehicle[] }>(
    ["vehicles", company.public_id, "only", only],
    `/c/${company.public_id}/vehicles?only=${only}`,
    Boolean(only),
  );
  const vehicles = only ? filtered : all;
  const locations = useLocations();
  const tagsOf = useTagsOf("vehicle");
  // Links of the earlier tabs (?tab=managed, ?tab=client) keep working.
  const tab = params.get("tab");
  const wanted = params.get("view");
  // Trips are a view of the garage, with their rights (decision of 11.11.2026). Inspections
  // have no list of their own: they are found in the vehicle, the rental or the service.
  // The archive is a list of its own beside the fleet and the client vehicles, open to those
  // with the right to it (customer's decision of 07.12.2026); the earlier address of the
  // switch (?archive=1) leads to it.
  const mayArchive = can("vehicle.archive.view");
  const view: View =
    mayArchive && (tab === "archive" || params.get("archive") === "1") ? "archive" : tab === "client" ? "client" : "list";
  // The kinds shown: as the address names them, and by an address that names none — as the
  // user has left them.
  const keptKind = kept.kinds.length === 1 && (kept.kinds[0] === "own" || kept.kinds[0] === "managed") ? kept.kinds[0] : "";
  const rel = params.get("rel") ?? (tab === "managed" || tab === "own" ? tab : keptKind);
  const shown = new Set<Relation>(view === "client" ? ["client"] : rel === "own" || rel === "managed" ? [rel] : FLEET);
  const archive = view === "archive";
  const go = (changes: { view?: View; rel?: string }) => {
    const next = { view, rel, ...changes };
    setParams(
      Object.fromEntries(
        Object.entries({
          tab: next.view === "list" ? "" : next.view,
          rel: next.view === "list" ? next.rel : "",
        }).filter(([, value]) => value),
      ),
    );
  };
  // Both switches are on at first; the last one that is on stays on.
  const toggle = (key: "own" | "managed") => {
    if (shown.has(key) && shown.size === 1) return;
    const one = shown.has(key) ? (key === "own" ? "managed" : "own") : "";
    keep({ kinds: one ? [one] : [...FLEET] });
    go({ rel: one });
  };
  // One list (customer's decision of 07.12.2026): the vehicles are not divided by their
  // locations, the location is a column. Client vehicles have no location (§ 8.1.2).
  // Vehicles on a warehouse are stock items, shown in «Warehouse» (§ 8.1.5).
  const places = locations.data?.locations ?? [];
  // A vehicle put on a warehouse stays in the list of the garage, marked, at the location of
  // its warehouse (customer's words of 07.12.2026); the park of the rental does not show it.
  const placeOf = (v: Vehicle) =>
    places.find((l) => l.id === (v.storage?.location_id ?? v.location_id))?.name ?? t("vehicles.no_location");
  const [q, setQ] = useState("");
  const needle = q.trim().toLowerCase();
  const listed = (vehicles.data?.vehicles ?? []).filter(
    // The archive holds every archived card, whatever it was and wherever it was left.
    (v) =>
      archive
        ? v.state === "archived"
        : (only ? v.storage === null : shown.has(v.relation as Relation) && (view === "list" || v.storage === null)) &&
          v.state !== "archived",
  );
  // The vehicles whose maintenance is required or soon, as in the park (customer's decision of
  // 26.12.2026). Only the fleet has maintenance rules: neither the client vehicles nor the archive.
  const maintenance = useMaintenanceDue(view === "list");
  const due = dueByVehicle(maintenance.data?.due ?? []);
  // Without an answer about the maintenance the list is not narrowed by it.
  const dueOnly = kept.due && view === "list" && (maintenance.isLoading || Boolean(maintenance.data));
  const scoped = listed.filter((v) => !dueOnly || due.has(v.id)).filter(
    // The search of the section (customer's decision of 13.12.2026); what it looks through is
    // the agent's choice, as in the park.
    (v) =>
      !needle ||
      [v.name, v.vehicle_id, v.characteristics.plate, v.characteristics.vin, v.owner?.name].some((word) =>
        (word ?? "").toLowerCase().includes(needle),
      ),
  );
  // The tags are a column of the garage, after the odometer; its heading offers the tags the
  // vehicles of the list carry, and the list shows the rows that carry every marked one
  // (customer's remark of 07.12.2026).
  const carried = new Set(scoped.flatMap((v) => tagsOf(v.id).map((tag) => tag.id)));
  const list = fleetRows(scoped, look, tagsOf, placeOf, places.map((l) => l.name)).filter((v) =>
    tagIds.every((id) => tagsOf(v.id).some((tag) => tag.id === id)),
  );
  // What the ticks of a column offer: what the list has.
  const distinct = (values: string[]) => [...new Set(values)].sort((x, y) => x.localeCompare(y, undefined, { numeric: true }));
  const models = distinct(scoped.map(modelOf));
  const placeNames = view === "list" ? distinct(scoped.map(placeOf)) : null;
  // A new vehicle starts with the relation of the list it is created from.
  const newRelation = view === "client" ? "client" : shown.size === 1 && shown.has("managed") ? "managed" : "own";
  const actions: [boolean, string, string][] =
    view === "archive"
      ? []
      : view === "client"
      ? [
          [can("vehicle.create"), `/vehicles/new?relation=client`, t("vehicles.create_button")],
        ]
      : [
          [can("vehicle.create"), `/vehicles/new?relation=${newRelation}`, t("vehicles.create_button")],
        ];
  // A rental, a booking, a service operation and a move are created in their own sections and
  // in the card of the vehicle, not from the list of the garage (decision of 14.11.2026).
  const allowed = actions.filter(([may]) => may);
  // The schedule and the trips moved to «Rental» (decision of 14.11.2026); old addresses lead there.
  if (wanted === "schedule" || wanted === "trips") {
    return <Navigate to={companyPath(company, `${workHome(company)}?tab=${wanted}`)} replace />;
  }
  return (
    <div className="page full">
      <h1 className="sr-only">{t("nav.garage")}</h1>
      <CompanyTabs
        current="garage"
        end={
          <div className="section-end">
            <SectionSearch compact value={q} onSearch={setQ} />
          </div>
        }
      />
      {/* The fleet and the client vehicles are two lists that never mix: tabs under the tabs of
          the section, put in order by the same button (customer's decision of 24.11.2026). The
          switches of one list — «own», «managed», «archive» — stay switches. */}
      <SectionTabs
        sub
        second
        section="garage_lists"
        label={t("vehicles.scope_title")}
        current={view}
        tabs={[
          { key: "list" as View, text: t("vehicles.scope_fleet") },
          { key: "client" as View, text: t("vehicles.tab_client") },
          ...(mayArchive ? [{ key: "archive" as View, text: t("vehicles.archive_switch") }] : []),
        ]}
        onSelect={(key) => go({ view: key })}
        // In the line of these tabs (customer's decisions of 07.12.2026): after them — the kinds
        // of the fleet, glued into one control (the client vehicles have none); at the right
        // end — the archive of the list shown and, at its right, a new vehicle.
        after={
          view !== "list" ? null : (
            <div className="list-filters">
              <div className="toggle-group" role="group" aria-label={t("rentals.park_shown")} data-testid="garage-bar">
                {FLEET.map((key) => (
                  <button key={key} type="button" aria-pressed={shown.has(key)} onClick={() => toggle(key)}>
                    {t(`vehicles.tab_${key}`)}
                  </button>
                ))}
              </div>
              <DueSwitch count={listed.filter((v) => due.has(v.id)).length} on={dueOnly} onChange={(on) => keep({ due: on })} />
            </div>
          )
        }
        end={
          <div className="garage-end" role="group" aria-label={t("vehicles.actions_title")} data-testid="garage-side">
            {allowed.map(([, path, label]) => (
              <Link key={path} className="button secondary" to={companyPath(company, path)}>
                {label}
              </Link>
            ))}
          </div>
        }
      />
      {only ? (
        <p className="small muted">
          {t(`vehicles.only_${only}`)} ·{" "}
          <Link to={companyPath(company, "/vehicles")}>{t("vehicles.only_reset")}</Link>
        </p>
      ) : null}
      {/* Inspections started on this device and not sent yet (§ 10.4.2–10.4.4): shown only
          while there are any, so that none is lost. */}
      <DraftsPanel scope={scope} base={companyPath(company)} zone={company.timezone ?? "UTC"} canCreate={can("inspection.create")} />
      {vehicles.isLoading || (dueOnly && maintenance.isLoading) ? <Loading /> : null}
      {vehicles.data && scoped.length === 0 && !(dueOnly && maintenance.isLoading) ? (
        <Card>
          <p className="muted">{t(archive ? "vehicles.archive_none" : dueOnly && listed.length ? "rentals.none_found" : "vehicles.none")}</p>
        </Card>
      ) : null}
      {vehicles.data && scoped.length ? (
        <Card>
          {view === "list" ? cols.button : null}
          <div className="table-scroll">
            <table className="fleet-table flat" ref={cols.ref}>
              <colgroup>
                <col className="col-body" />
                <col className="col-name" />
                <col className="col-model" />
                <col className="col-plate" />
                <col className="col-odometer" />
                <col className="col-tags" />
                <col className="col-owner" />
                <SpecCols />
                {view === "client" ? null : <col className="col-location" />}
                {archive ? <col className="col-archive" /> : null}
              </colgroup>
              <FleetHeads
                look={look}
                onChange={setLook}
                models={models}
                plates={distinct(scoped.map((v) => v.characteristics.plate ?? ""))}
                bodies={distinct(scoped.map((v) => v.characteristics.body_type ?? ""))}
                specs={specsOf(scoped)}
                locations={placeNames}
                odometer={t("vehicles.odometer")}
                tags={<TagsHead kind="vehicle" chosen={tagIds} onChange={setTagIds} only={carried} />}
                rest={archive ? [t("vehicles.relation"), t("vehicles.archive_column")] : []}
              />
              <tbody>
                {list.map((vehicle) => (
                  <tr key={vehicle.id} className={!archive && vehicle.storage ? "limited" : undefined}>
                    {/* The picture and the name are cells of their own, as in the park
                        (customer's remark of 12.12.2026). */}
                    <td className="body-cell">
                      <VehicleTypeIcon type={vehicle.characteristics.vehicle_type} body={vehicle.characteristics.body_type} />
                    </td>
                    <td className="name-cell">
                      {/* The managed ones carry no mark (customer's remark of 07.12.2026):
                          the pair «own | managed» over the list tells them apart. */}
                      <Link to={companyPath(company, `/vehicles/${vehicle.id}`)}>{vehicle.name}</Link>
                      {/* The garage is a list of the vehicles, with no occupancy (customer's
                          decision of 07.12.2026); the one on a warehouse says so by its ID. */}
                      <div className="muted small">
                        {vehicle.vehicle_id}
                        {!archive && vehicle.storage ? ` · ${t("vehicles.stored_badge")}` : ""}
                      </div>
                      {view === "list" ? <DueMark rules={due.get(vehicle.id)} /> : null}
                    </td>
                    <td data-label={t("vehicles.model_column")}>
                      <span>{modelOf(vehicle)}</span>
                    </td>
                    <td data-label={t("vehicles.plate_column")}>
                      {vehicle.characteristics.plate ? <span>{vehicle.characteristics.plate}</span> : null}
                    </td>
                    <td className="odometer-cell" data-label={t("vehicles.odometer")}>
                      {vehicle.odometer ? `${Number(vehicle.odometer.value)} ${vehicle.odometer.unit}` : null}
                      {view === "list" ? <DueMark rules={due.get(vehicle.id)} /> : null}
                    </td>
                    <td data-label={t("tags.title")}>
                      <RowTags tags={tagsOf(vehicle.id)} />
                    </td>
                    <OwnerCell vehicle={vehicle} />
                    <SpecCells vehicle={vehicle} />
                    {/* The archive: what the card was, since when it is there and why. */}
                    {archive ? <td data-label={t("vehicles.relation")}>{t(`vehicles.relation_${vehicle.relation}`)}</td> : null}
                    {archive ? (
                      <td data-label={t("vehicles.archive_column")}>
                        {vehicle.archive?.at ? when(vehicle.archive.at) : null}
                        <div className="muted small">{vehicle.archive?.reason}</div>
                      </td>
                    ) : null}
                    {view !== "list" ? null : (
                      <td className="last-place" data-label={t("vehicles.location")}>
                        <span>{placeOf(vehicle)}</span>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {list.length === 0 && (isNarrowed(look) || tagIds.length) ? <p className="muted">{t("rentals.none_found")}</p> : null}
        </Card>
      ) : null}
    </div>
  );
}

// The main data of the vehicle in the order the customer named on 12.11.2026: what does not
// change (the colour aside). The rest of the characteristics follow in the second column.
const MAIN = [
  "vehicle_type", "make", "model", "year", "body_type", "color", "vin", "body_number", "chassis_number",
  "frame_number", "engine_number", "engine_volume_cc", "power_hp", "fuel_type", "tank_volume_l", "battery_kwh",
];

/** Identification data and characteristics of the vehicle; a coincidence of VIN or plate with
 * another vehicle is shown as a reason to check (§ 8.6.3). */
function VehicleFacts({ vehicle }: { vehicle: Vehicle }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const c = vehicle.characteristics;
  const option = (prefix: string, value: string) => (value ? t(`${prefix}.${value}`) : "");
  const can = useCan();
  const company = useCompany();
  const owner = vehicle.owner;
  // Not given is said plainly (decision of 24.10.2026).
  const ownerText = !owner
    ? vehicle.relation === "own"
      ? company.display_name
      : t("vehicles.owner_not_given")
    : owner.kind === "company"
      ? (owner.company?.display_name ?? "")
      : owner.kind === "client"
        ? (owner.client?.name ?? "")
      : owner.kind === "counterparty"
        ? (owner.counterparty?.name ?? "")
      : owner.kind === "profile"
        ? [owner.name, owner.lookup, owner.contact, owner.address].filter(Boolean).join(", ")
        : owner.kind === "none"
          ? t("vehicles.owner_not_given")
          : [owner.name, owner.contact, owner.address].filter(Boolean).join(", ");
  // The owner kept as a card — an investor or a client — opens that card (customer's remark
  // of 26.11.2026); only for who may see its list.
  const ownerCard =
    owner?.kind === "counterparty" && owner.counterparty && can("investor.view")
      ? { name: owner.counterparty.name, path: `/clients/investors/${owner.counterparty.id}` }
      : owner?.kind === "client" && owner.client && (can("client.list") || can("client.find"))
        ? { name: owner.client.name, path: `/clients/${owner.client.id}` }
        : null;
  const working = vehicle.working_values ?? {};
  const confirmed = new Set(vehicle.confirmed_fields ?? []);
  const facts: [string, string, string?][] = [
    [
      t("vehicles.section_owner"),
      // Only the owner of a managed vehicle is asked to confirm (§ 8.3.1, § 8.3.13).
      owner?.source === "ownership_change"
        ? `${t("vehicles.owner_new_after_change")}${owner.confirmed ? "" : ` (${t(owner.waiting ? "vehicles.owner_waiting" : "vehicles.owner_unconfirmed")})`}`
        : vehicle.relation === "managed" && owner && owner.kind !== "none" && !owner.confirmed
          ? `${ownerText} (${t(owner.waiting ? "vehicles.owner_waiting" : "vehicles.owner_unconfirmed")})`
          : ownerText,
    ],
    [t("vehicles.vehicle_type"), c.vehicle_type ? t(`vehicles.type_${c.vehicle_type}`) : "", "vehicle_type"],
    [t("vehicles.make"), c.make_name, "make"],
    [t("vehicles.model"), c.model_name, "model"],
    [t("vehicles.year"), c.year ? String(c.year) : "", "year"],
    [t("vehicles.odometer"), vehicle.odometer ? `${Number(vehicle.odometer.value)} ${vehicle.odometer.unit}` : "", "#odometer"],
    [t("vehicles.color"), c.color, "color"],
    // Only the number: the country of registration is kept but not shown (decision of 12.11.2026).
    [t("vehicles.plate"), c.plate, "#plate"],
    [t("vehicles.plate_region"), c.plate_region ?? ""],
    [t("vehicles.vin"), c.vin, "vin"],
    [t("vehicles.body_number"), c.body_number, "body_number"],
    [t("vehicles.chassis_number"), c.chassis_number, "chassis_number"],
    [t("vehicles.frame_number"), c.frame_number, "frame_number"],
    [t("vehicles.engine_number"), c.engine_number, "engine_number"],
    [t("vehicles.body_type"), option("vehicles.body", c.body_type), "body_type"],
    [t("vehicles.fuel_type"), option("vehicles.fuel", c.fuel_type), "fuel_type"],
    [t("vehicles.transmission"), option("vehicles.gearbox", c.transmission), "transmission"],
    [t("vehicles.drive"), option("vehicles.drives", c.drive), "drive"],
    [t("vehicles.engine_volume_cc"), c.engine_volume_cc ? String(c.engine_volume_cc) : "", "engine_volume_cc"],
    [t("vehicles.power_hp"), c.power_hp ? String(c.power_hp) : "", "power_hp"],
    [t("vehicles.seats"), c.seats ? String(c.seats) : "", "seats"],
    [t("vehicles.doors"), c.doors !== null ? String(c.doors) : "", "doors"],
    [t("vehicles.manufacturer"), c.manufacturer ?? "", "manufacturer"],
    [t("vehicles.manufacture_country"), c.manufacture_country ?? "", "manufacture_country"],
    [t("vehicles.modification"), c.modification ?? "", "modification"],
    [t("vehicles.tank_volume_l"), c.tank_volume_l ?? "", "tank_volume_l"],
    [t("vehicles.battery_kwh"), c.battery_kwh ?? "", "battery_kwh"],
    [t("vehicles.range_km"), c.range_km ? String(c.range_km) : "", "range_km"],
    [t("vehicles.gears"), c.gears ? String(c.gears) : "", "gears"],
    [t("vehicles.curb_weight_kg"), c.curb_weight_kg ? String(c.curb_weight_kg) : "", "curb_weight_kg"],
    [t("vehicles.gross_weight_kg"), c.gross_weight_kg ? String(c.gross_weight_kg) : "", "gross_weight_kg"],
    [t("vehicles.payload_kg"), c.payload_kg ? String(c.payload_kg) : "", "payload_kg"],
    [t("vehicles.cargo_volume_m3"), c.cargo_volume_m3 ?? "", "cargo_volume_m3"],
    [t("vehicles.power_kw"), c.power_kw ?? "", "power_kw"],
    [t("vehicles.vehicle_category"), c.vehicle_category ?? "", "vehicle_category"],
    [t("vehicles.eco_class"), c.eco_class ?? "", "eco_class"],
    [t("vehicles.type_approval"), c.type_approval ?? "", "type_approval"],
    [t("vehicles.special_marks"), c.special_marks ?? "", "special_marks"],
    [t("vehicles.inventory_number"), c.inventory_number ?? ""],
    [t("vehicles.barcode"), c.barcode ?? ""],
  ];
  // A value chosen from a list is named, not shown by its code.
  const lists: Record<string, string> = {
    body_type: "vehicles.body",
    fuel_type: "vehicles.fuel",
    transmission: "vehicles.gearbox",
    drive: "vehicles.drives",
  };
  const named = (field: string, display: string) =>
    !display
      ? "—"
      : field === "vehicle_type"
        ? t(`vehicles.type_${display}`)
        : lists[field]
          ? option(lists[field], display)
          : display;
  const renderFacts = (column: [string, string, string?][]) => (
            <dl className="facts">
              {column
                .filter(([, value, field]) => value || (field && working[field]))
                .map(([label, value, field]) => {
            // § 8.2.1: the card's own working value is shown with the mark of the discrepancy.
            const own = field ? working[field] : undefined;
            return (
              <div key={label} style={{ display: "contents" }}>
                <dt>{label}</dt>
                <dd>
                  {own ? (
                    <>
                      {named(field ?? "", own.display)}{" "}
                      <span className="badge warn">
                        {t(own.owner_newer ? "vehicles.owner_newer_mark" : "vehicles.working_value_mark", {
                          value: named(field ?? "", own.global.display),
                        })}
                      </span>
                    </>
                  ) : label === t("vehicles.section_owner") && ownerCard && value.startsWith(ownerCard.name) ? (
                    <>
                      <Link to={companyPath(company, ownerCard.path)} data-testid="owner-card-link">
                        {ownerCard.name}
                      </Link>
                      {value.slice(ownerCard.name.length)}
                    </>
                  ) : (
                    value
                  )}
                  {field && confirmed.has(field) ? (
                    <span className="badge ok" style={{ marginLeft: 6 }}>
                      {t("vehicles.confirmed_mark")}
                    </span>
                  ) : null}
                </dd>
              </div>
            );
          })}
            </dl>
  );
  return (
    <Card>
      {/* The tab is named «Main» already, so the block has no title of its own; the pencil
          stands in its right corner (customer's remark of 24.11.2026). */}
      {can("vehicle.edit") && vehicle.state !== "archived" ? (
        <div className="corner-action">
          <IconButton
            icon="edit"
            label={t("common.edit")}
            onClick={() => navigate(companyPath(company, `/vehicles/${vehicle.id}/edit`))}
          />
        </div>
      ) : null}
      {c.identifier_matches.length ? (
        <div className="alert warn">
          {c.identifier_matches.map((m) => t(`vehicles.match_${m}`)).join(" ")}
        </div>
      ) : null}
      {/* Two columns (decisions of 12.11.2026): the characteristics on the left; on the right the
          plate and the owner, and under them the documents — the documents of a vehicle follow
          its plate. Documents are added and changed in the settings of the card. */}
      <div className="facts-columns">
        {renderFacts([
          ...MAIN.flatMap((key) => facts.filter(([, , field]) => field === key)),
          ...facts.filter(([, , field]) => field === "#odometer"),
          ...facts.filter(([, , field]) => field && !field.startsWith("#") && !MAIN.includes(field)),
        ])}
        <div>
          {/* The photos stand above the plate: the documents under it may be many (decision of
              17.11.2026). */}
          <VehiclePhotos vehicle={vehicle} />
          {/* The owner, then the registration number and its region — the order of the tab
              «Ownership» (customer's remark of 24.11.2026); then the labels of the card. */}
          {renderFacts([
            ...facts.filter(([label]) => label === t("vehicles.section_owner")),
            ...facts.filter(([, , field]) => field === "#plate"),
            ...facts.filter(([label, , field]) => !field && label !== t("vehicles.section_owner")),
          ])}
          <h3 style={{ marginTop: 20 }}>{t("nav.documents")}</h3>
          <GlobalDocumentsList vehicle={vehicle} />
          <VehicleDocumentsList vehicle={vehicle} />
        </div>
      </div>
      {vehicle.changes_global === false ? (
        <p className="muted small">{t("vehicles.not_owner_hint")}</p>
      ) : null}
    </Card>
  );
}

/** Vehicle card: name, relation, accounting location, odometer unit, allowed contexts, tariffs,
 * rentals (§ 8.1, § 8.5, § 8.7.7). */
export function VehiclePage() {
  const { t } = useTranslation();
  // The card of the window, or of the address of the page; so are its tabs.
  const id = useCardId();
  const frame = useCardFrame();
  const company = useCompany();
  const can = useCan();
  const client = useQueryClient();
  const [search, setSearch] = useCardParams();
  const firstTab = useFirstTab("vehicle_card");
  const firstSettings = useFirstTab("vehicle_settings");
  const firstHistory = useFirstTab("vehicle_history");
  const mayRecord = useMayRecord();
  const [addingTrip, setAddingTrip] = useState(false);
  const [addingDocument, setAddingDocument] = useState(false);
  const [archivedDocuments, setArchivedDocuments] = useState(false);
  const navigate = useNavigate();
  const route = useLocation();
  const draftScope = useScope();
  const vehicle = useApi<{ vehicle: Vehicle }>(["vehicle", company.public_id, id], `/c/${company.public_id}/vehicles/${id}`);
  const locations = useLocations();
  const rentals = useRentals(can("rental.view"));
  const update = useCommand<Record<string, unknown>, unknown>(`/c/${company.public_id}/vehicles/${id}`, "PATCH");
  if (vehicle.isLoading) return <div className="page"><Loading /></div>;
  const data = vehicle.data?.vehicle;
  if (!data) return <div className="page"><ErrorMessage error={null} /></div>;
  // § 8.6.6: a merged duplicate redirects to the main card.
  if (data.state === "merged" && data.merged_into) {
    return <Navigate to={companyPath(company, `/vehicles/${data.merged_into.id}`)} replace />;
  }
  const location = locations.data?.locations.find((l) => l.id === data.location_id);
  const timeZone = location?.timezone ?? company.timezone ?? "UTC";
  // The rentals of the duplicates merged into this card are shown here too (§ 8.6.6).
  const family = new Set([data.id, ...(data.merged_cards ?? []).map((m) => m.id)]);
  // Rentals and bookings together, the latest first (customer's remark of 24.11.2026).
  const startOf = (r: { actual_start: string | null; booking?: { planned_start: string } | null }) =>
    r.actual_start ?? r.booking?.planned_start ?? null;
  const own = (rentals.data?.rentals ?? [])
    .filter((r) => family.has(r.vehicle_card_id))
    .sort((a, b) => (startOf(b) ?? "").localeCompare(startOf(a) ?? ""));
  // Rental, moves, tariffs and contexts concern only own and managed vehicles in the garage
  // (§ 8.1.2, § 8.1.5).
  const stored = data.storage !== null;
  const isClient = data.relation === "client" || stored;

  const current = data;
  async function save(changes: Record<string, unknown>) {
    if ((await update.run({ ...changes, expected_version: current.version })) !== null) {
      await client.invalidateQueries({ queryKey: ["vehicle", company.public_id, id] });
      await client.invalidateQueries({ queryKey: ["vehicles", company.public_id] });
      await client.invalidateQueries({ queryKey: ["readiness", company.public_id] });
    }
  }

  function toggleContext(type: string) {
    const next = current.contexts.includes(type)
      ? current.contexts.filter((c) => c !== type)
      : [...current.contexts, type];
    void save({ contexts: next });
  }

  // The card is split into tabs instead of one long sheet (customer's decision of 11.11.2026).
  // A vehicle in a warehouse or of a client has fewer of them (§ 8.1.2, § 8.1.5).
  // Service and finance are tabs of their own; rentals, moves, inspections, ownership and the
  // journal of changes stand under «History» (customer's decision of 02.01.2027). There is no
  // tab of tasks.
  const tabs: CardTab[] = [
    "main",
    ...(stored ? [] : (["service"] as CardTab[])),
    ...(isClient ? [] : (["finance"] as CardTab[])),
    "history",
    "settings",
  ];
  const historyParts = HISTORY_PARTS.filter(
    (key) =>
      (key !== "rentals" || (!isClient && can("rental.view"))) &&
      (key !== "moves" || !isClient) &&
      (key !== "inspections" || !stored),
  );
  // Old addresses: damages are shown with the inspections, documents on the main tab; the
  // former tabs of their own are parts of the history, and so is the journal of changes, which
  // stood in the settings.
  const old: Record<string, string> = { damages: "inspections", documents: "main", tasks: "main" };
  const named = old[search.get("tab") ?? ""] ?? search.get("tab") ?? "";
  const former = HISTORY_PARTS.find((key) => key === named);
  const journal = named === "settings" && search.get("part") === "history";
  // The merge of a duplicate is an action: it stands in the settings.
  const asked = search.get("merge") ? "settings" : former || journal ? "history" : named;
  const tab: CardTab = tabs.find((key) => key === asked) ?? firstTab(tabs) ?? "main";
  const askedHistory = former ?? (journal ? "changes" : named === "history" ? search.get("part") : null);
  const historyPart: HistoryPart =
    historyParts.find((key) => key === askedHistory) ?? firstHistory(historyParts) ?? "changes";
  // What the blocks below are shown by.
  const part: HistoryPart | null = tab === "history" ? historyPart : null;
  const askedSettings = search.get("merge") ? "card" : search.get("part");
  // A client vehicle is only serviced: it has no tariffs.
  // What is passed to the owner is set only after the link with him is confirmed; until then
  // the tab «Access» offers the confirmation — of a managed vehicle — and is not shown at all
  // when it has nothing (customer's decision of 24.11.2026).
  const linked = Boolean(data.disclosure?.confirmed_since);
  const hasAccess = data.relation === "managed" || linked;
  const settingsParts = SETTINGS_PARTS.filter(
    (key) => (key !== "tariffs" || !isClient) && (key !== "access" || hasAccess),
  );
  const settingsPart: SettingsPart =
    settingsParts.find((key) => key === askedSettings) ?? firstSettings(settingsParts) ?? "general";
  const openTab = (key: CardTab) => setSearch({ tab: key }, { replace: true });
  const openSettings = (key: SettingsPart) => setSearch({ tab: "settings", part: key }, { replace: true });
  const openHistory = (key: HistoryPart) => setSearch({ tab: "history", part: key }, { replace: true });
  // What is begun from a part of the history — a rental, a trip, an inspection — is one small
  // button at the right end of the line of its tabs (customer's remark of 02.01.2027). A
  // vehicle that is rented now is only booked; one that is not is rented or booked (customer's
  // decision of 02.01.2027); neither is offered for a vehicle that may not be given out.
  const given = data.state === "active" && data.restriction?.state !== "active";
  const mayRent = given && !own.some((r) => r.state === "active") && can("rental.issue");
  const mayBook = given && can("rental.book");
  const historyAction =
    historyPart === "rentals" ? (
      mayRent || mayBook ? (
        <div className="row-actions">
          {mayRent ? (
            <Link className="button secondary small-button" to={companyPath(company, `/rentals/new?vehicle=${data.id}`)}>
              {t("rentals.side_rental")}
            </Link>
          ) : null}
          {mayBook ? (
            <Link className="button secondary small-button" to={companyPath(company, `/rentals/book?vehicle=${data.id}`)}>
              {t("rentals.side_booking")}
            </Link>
          ) : null}
        </div>
      ) : null
    ) : historyPart === "moves" ? (
      !isClient && (can("delivery.create") || mayRecord) && data.location_id !== null ? (
        <button type="button" className="secondary small-button" onClick={() => setAddingTrip(true)}>
          {t("trips.new")}
        </button>
      ) : null
    ) : historyPart === "inspections" ? (
      can("inspection.create") && data.state === "active" ? (
        <Link className="button secondary small-button" to={companyPath(company, newPath({ vehicle: data.id }))}>
          {t("inspections.new")}
        </Link>
      ) : null
    ) : null;

  return (
    <div className="page wide vehicle-card">
      {/* One line (decision of 12.11.2026): the name, the ID of the vehicle in the system and its
          relation to the company — so that the tabs stand higher. */}
      <div className="title-head">
        {/* Back to where the card was opened from — the list, the schedule, a trip (decision of
            14.11.2026). The tabs of the card replace the address, so one step back leaves the
            card. Opened by a direct address, the card leads back to the list. */}
        {/* In a window there is no way back: the window is closed. */}
        {frame ? null : (
          <IconButton
            icon="back"
            label={route.key !== "default" ? t("common.back") : t("nav.garage")}
            onClick={() => (route.key !== "default" ? navigate(-1) : navigate(companyPath(company, "/vehicles")))}
          />
        )}
        <div className="title-block">
          <div className="title-line">
            <h1>{data.name}</h1>
            {/* Whose the vehicle is stands beside its name, grey; the sign of the page comes
                after it (customer's decision of 02.01.2027). */}
            <span className="badge" data-testid="vehicle-relation">
              {t(`vehicles.relation_${data.relation}`)}
            </span>
            <OpenPageLink />
          </div>
          <CopyId id={data.vehicle_id} />
        </div>
        <div className="title-tags">
          <TagsLine kind="vehicle" id={data.id} />
        </div>
      </div>
      {stored ? (
        <div className="alert warn">
          {t("vehicles.in_warehouse", {
            location: locations.data?.locations.find((l) => l.id === data.storage?.location_id)?.name ?? "—",
          })}
          {/* While it lies on a warehouse its page of the stock is the main one: the way back
              to it is here (customer's remark of 08.12.2026). */}
          {can("warehouse.view") ? (
            <>
              {" "}
              {/* Opened in a window over that very page, the card steps aside. */}
              <Link to={companyPath(company, `/warehouse/stock/vehicle/${data.id}`)} onClick={() => frame?.close()}>
                {t("vehicles.in_warehouse_open")}
              </Link>
            </>
          ) : null}
        </div>
      ) : null}
      <PendingMergeBanner vehicle={data} />
      <OperationalDisputeBanner vehicle={data} />
      <OwnerDataBanner vehicle={data} />
      {data.state === "archived" ? (
        <div className="alert">{t("vehicles.archived_read_only")}</div>
      ) : null}
      {data.restriction?.state === "active" ? (
        <div className="alert warn">{t("vehicles.restricted_banner")}</div>
      ) : null}
      {/* The owner took his consent to the management back: seen on every tab until the company
          names another owner, asks him again or ends the management (decision of 26.11.2026). */}
      {data.owner?.withdrawn_at ? (
        <div className="alert warn" data-testid="owner-withdrew-banner">{t("vehicles.owner_withdrew_banner")}</div>
      ) : null}
      <SectionTabs
        section="vehicle_card"
        current={tab}
        tabs={tabs.map((key) => ({ key, text: t(`vehicles.card_${key}`) }))}
        onSelect={openTab}
      />
      {tab === "main" ? (
      <>
      <VehicleFacts vehicle={data} />
      {/* Only the conflicts being checked now; the closed ones are history (customer's remark of
          24.11.2026). */}
      <ConflictsCard vehicle={data} only="open" />
      <ProposalsCard vehicle={data} />
      </>
      ) : null}
      {/* Name, contexts of use and the odometer with its unit (decision of 11.11.2026: these are
          settings, not characteristics). */}
      {tab === "settings" ? (
        <>
          <SectionTabs
            sub
            section="vehicle_settings"
            current={settingsPart}
            tabs={settingsParts.map((key) => ({ key, text: t(`vehicles.settings_${key}`) }))}
            onSelect={openSettings}
            // A document is added by a small button at the right end of the line of the tabs
            // (customer's remark of 02.01.2027).
            // The archived documents are shown by a switch in the same line, as everywhere
            // (customer's remark of 02.01.2027).
            end={
              settingsPart === "documents" ? (
                <div className="row-actions">
                  {(data.card_documents ?? []).some((d) => d.state === "archived") ? (
                    <Switch name={t("rentals.catalog_archived")} checked={archivedDocuments} onChange={setArchivedDocuments}>
                      {t("rentals.catalog_archived")}
                    </Switch>
                  ) : null}
                  {can("vehicle.edit") && data.state === "active" ? (
                    <button type="button" className="secondary small-button" onClick={() => setAddingDocument(true)}>
                      {t("vehicles.document_add")}
                    </button>
                  ) : null}
                </div>
              ) : null
            }
          />
          {settingsPart === "general" ? (
            // The blocks stand beside each other, the odometer first (customer's remark of
            // 02.01.2027; the order is his example, not confirmed).
            <div className="tile-grid">
              <OdometerCard vehicle={data} />
              {/* What the vehicle is used in, with the readiness beside the mark it belongs to,
                  and the restriction — one block (customer's remark of 24.11.2026). The name is
                  not repeated: it stands in the head of the card and is changed by the pencil
                  of the main tab. A client vehicle is only serviced: nothing to allow (decision
                  of 24.10.2026). */}
              {isClient ? null : (
                <Card>
                  <h3 style={{ display: "flex", alignItems: "center", gap: 6 }}>
                    {t("vehicles.contexts")} <Info text={t("vehicles.contexts_hint")} />
                  </h3>
                  {USAGE_CONTEXTS.map((type) => (
                    <div key={type} style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
                      <label>
                        <input
                          type="checkbox"
                          disabled={!can("vehicle.edit")}
                          checked={data.contexts.includes(type)}
                          onChange={() => toggleContext(type)}
                        />{" "}
                        {t(`contexts.${type}`)}
                      </label>
                      {type === "rental" && data.contexts.includes(type) ? (
                        data.rental_readiness.ready ? (
                          <span className="badge ok">{t("setup.ready")}</span>
                        ) : (
                          <span className="badge warn">
                            {data.rental_readiness.missing.map((m) => t(`vehicles.missing_${m}`)).join("; ")}
                          </span>
                        )
                      ) : null}
                    </div>
                  ))}
                  <ErrorMessage error={update.error} />
                  <div style={{ marginTop: 16 }}>
                    <RestrictionCard vehicle={data} bare />
                  </div>
                </Card>
              )}
              {isClient ? <RestrictionCard vehicle={data} /> : null}
            </div>
          ) : null}
          {/* The tariffs of the vehicle with what they hold for it, changed here (customer's
              remark of 24.11.2026). */}
          {settingsPart === "tariffs" ? <VehicleTariffTerms vehicleId={data.id} /> : null}
          {settingsPart === "documents" ? (
            <>
              {/* Documents of the vehicle are added and changed here (decision of 12.11.2026);
                  making a document by a template is not offered in the card of a vehicle. */}
              <VehicleDocumentsSettings vehicle={data} adding={addingDocument} onAdded={() => setAddingDocument(false)} showArchived={archivedDocuments} />
              {/* The owner's documents and the company's copies of them (§ 8.2.3, § 8.2.7) — only
                  when there are any. */}
              {data.global_documents?.documents.length || data.global_documents?.copies.length ? (
                <GlobalDocumentsCard vehicle={data} />
              ) : null}
            </>
          ) : null}
          {settingsPart === "access" ? (
            // The two blocks stand beside each other, each as wide as its content needs
            // (customer's remark of 26.11.2026); on a narrow screen one goes under the other.
            <div className="access-pair" style={{ display: "flex", gap: 16, alignItems: "stretch", flexWrap: "wrap" }}>
              {data.relation === "managed" ? (
                <div style={{ flex: "1 1 340px", maxWidth: 480, minWidth: 0 }}>
                  <OwnerRequestCard vehicle={data} />
                </div>
              ) : null}
              {linked ? (
                <div style={{ flex: "1 1 340px", maxWidth: 480, minWidth: 0 }}>
                  <DisclosureCard vehicle={data} />
                </div>
              ) : null}
            </div>
          ) : null}
          {/* To end the management, to archive, to restore, to merge and to split are actions with
              the card itself (customer's remarks of 24.11.2026). */}
          {settingsPart === "card" ? (
            <>
              {/* The small buttons stand in one line, with no frame around each (customer's
                  remark of 02.01.2027). To a warehouse and back to the garage the vehicle goes
                  only in the records, not on the road: these are actions with the card, not
                  moves (customer's remark of 02.01.2027). */}
              <div className="plain-line">
                <RelationCard vehicle={data} />
                <MistakeCard vehicle={data} />
                {data.relation === "own" && !stored && data.state === "active" ? <TransferToWarehouse vehicle={data} /> : null}
                {stored && data.state === "active" ? <ReturnToGarage vehicle={data} /> : null}
              </div>
              <DisposeCard vehicle={data} />
              <SaleOfferCard vehicle={data} />
              <ReversalCard vehicle={data} />
              <MergeCard key={search.get("merge") ?? ""} vehicle={data} preselected={search.get("merge")} />
              <MergesCard vehicle={data} split />
            </>
          ) : null}
        </>
      ) : null}
      {tab === "service" ? (
        <>
          <VehicleService vehicle={data} />
          <VehicleParts vehicle={data} />
          {/* The damages of the vehicle are a matter of its upkeep (customer's remark of
              24.11.2026); an inspection shows its own damages in the tab of inspections. */}
          <VehicleDamagesCard vehicle={data} />
        </>
      ) : null}
      {/* The inspections and, beside them, the damages on the scheme of the vehicle — one tab
          (decision of 12.11.2026). */}
      {tab === "history" ? (
        <SectionTabs
          sub
          section="vehicle_history"
          current={historyPart}
          // Of a vehicle that is not the company's own there is no ownership to show: the tab
          // is named by what it holds (customer's decision of 02.01.2027).
          tabs={historyParts.map((key) => ({
            key,
            text: t(key === "ownership" && data.relation !== "own" ? "vehicles.history_relation" : `vehicles.history_${key}`),
          }))}
          onSelect={openHistory}
          end={historyAction}
        />
      ) : null}
      {part === "inspections" ? (
        <>
          {/* Inspections started on this device and not sent yet (§ 10.4.2–10.4.4). */}
          <DraftsPanel scope={draftScope} base={companyPath(company)} zone={timeZone} canCreate={can("inspection.create")} />
          <VehicleInspectionsSplit vehicle={data} zone={timeZone} />
        </>
      ) : null}
      {part === "rentals" ? <VehicleRentalsSplit rentals={own} zone={timeZone} /> : null}
      {part === "moves" ? (
        <>
          {isClient ? null : <VehicleMoves vehicle={data} adding={addingTrip} onAdded={() => setAddingTrip(false)} />}
        </>
      ) : null}
      {part === "ownership" ? (
        <>
          <HistoryCard vehicle={data} />
          {/* Only records stand in the history: nothing here changes the card (customer's
              decision of 24.11.2026). */}
          <DuplicatesHistory vehicle={data} />
        </>
      ) : null}
      {part === "changes" ? <VehicleJournal vehicle={data} /> : null}
      {tab === "finance" ? <VehicleFinance vehicle={data} /> : null}
    </div>
  );
}

/** A vehicle in a warehouse is moved to the garage as the same vehicle with its history
 * (§ 8.4.1). It moves to any location of the company, as it goes from the garage to any
 * warehouse, and only into a usage: the locations with a usage context are offered, the
 * contexts of the chosen one are marked — at least one; with no such location the button waits
 * (customer's decisions of 07.12.2026). */
function ReturnToGarage({ vehicle }: { vehicle: Vehicle }) {
  const { t } = useTranslation();
  const company = useCompany();
  const can = useCan();
  const client = useQueryClient();
  const locations = useLocations();
  const [asking, setAsking] = useState(false);
  const [target, setTarget] = useState("");
  const [marked, setMarked] = useState<string[]>([]);
  const move = useCommand<{ expected_version: number; contexts: string[]; location_id: string }, unknown>(
    `/c/${company.public_id}/vehicles/${vehicle.id}/to-garage`,
  );
  if (!can("vehicle.transfer_to_warehouse")) return null;
  const usageOf = (place: { contexts: { type: string; state: string }[] }) =>
    USAGE_CONTEXTS.filter((type) => place.contexts.some((c) => c.type === type && c.state === "enabled"));
  const places = (locations.data?.locations ?? []).filter((l) => l.state !== "deactivated" && usageOf(l).length > 0);
  const chosen = places.find((l) => l.id === target);
  const offered = chosen ? usageOf(chosen) : [];
  // The location chosen, its only context stands marked.
  const choose = (id: string) => {
    const usage = usageOf(places.find((l) => l.id === id) ?? { contexts: [] });
    setTarget(id);
    setMarked(usage.length === 1 ? [...usage] : []);
  };
  return (
    <Card>
      <div className="row-actions" style={{ justifyContent: "flex-start" }}>
        <button
          type="button"
          className="secondary small-button"
          disabled={places.length === 0}
          onClick={() => {
            // At first — the location of the warehouse the vehicle lies in, if it suits.
            choose(places.find((l) => l.id === vehicle.location_id)?.id ?? (places.length === 1 ? (places[0]?.id ?? "") : ""));
            setAsking(true);
          }}
        >
          {t("vehicles.garage_button")}
        </button>
        <Info text={t("vehicles.garage_text")} />
      </div>
      {locations.data && places.length === 0 ? (
        <p className="muted small" data-testid="garage-no-context">
          {t("vehicles.garage_no_context")}{" "}
          <Link to={companyPath(company, "/company/locations")}>{t("vehicles.garage_open_location")}</Link>
        </p>
      ) : null}
      {asking ? (
        <Modal title={`${t("vehicles.garage_button")}: ${vehicle.name}`} onClose={() => setAsking(false)}>
          <Field label={t("vehicles.location")}>
            <select value={target} onChange={(e) => choose(e.target.value)}>
              <option value="">—</option>
              {places.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.name}
                </option>
              ))}
            </select>
          </Field>
          {chosen ? (
            <fieldset className="choice" data-testid="garage-use">
              <legend>{t("vehicles.garage_use")}</legend>
              {offered.map((type) => (
                <label key={type} style={{ display: "block" }}>
                  <input
                    type="checkbox"
                    checked={marked.includes(type)}
                    onChange={() => setMarked(marked.includes(type) ? marked.filter((m) => m !== type) : [...marked, type])}
                  />{" "}
                  {t(`contexts.${type}`)}
                </label>
              ))}
            </fieldset>
          ) : null}
          <ErrorMessage error={move.error} />
          <div className="actions">
            <button
              type="button"
              disabled={!chosen || marked.length === 0 || move.pending}
              onClick={async () => {
                if ((await move.run({ expected_version: vehicle.version, contexts: marked, location_id: target })) !== null) {
                  setAsking(false);
                  await client.invalidateQueries({ queryKey: ["vehicle", company.public_id, vehicle.id] });
                  await client.invalidateQueries({ queryKey: ["vehicles", company.public_id] });
                }
              }}
            >
              {t("vehicles.garage_button")}
            </button>
          </div>
        </Modal>
      ) : null}
    </Card>
  );
}

/** An own vehicle is moved to a warehouse as the same asset with all its history (decision of
 * 24.10.2026; § 8.1.5, § 8.1.7). The button is always there, so that it is found; the move
 * switches off what the vehicle is used in by itself, and the window says so (customer's
 * decisions of 07.12.2026). Without a warehouse in the company the button waits. */
function TransferToWarehouse({ vehicle }: { vehicle: Vehicle }) {
  const { t } = useTranslation();
  const company = useCompany();
  const can = useCan();
  const client = useQueryClient();
  const locations = useLocations();
  const [asking, setAsking] = useState(false);
  const [target, setTarget] = useState("");
  const transfer = useCommand<{ context_id: string; expected_version: number }, unknown>(
    `/c/${company.public_id}/vehicles/${vehicle.id}/to-warehouse`,
  );
  if (!can("vehicle.transfer_to_warehouse")) return null;
  const warehouses = (locations.data?.locations ?? []).flatMap((l) =>
    l.state === "deactivated"
      ? []
      : l.contexts
          .filter((c) => c.type === "warehouse" && c.state === "enabled")
          .map((c) => ({ id: c.id, name: l.name })),
  );
  const used = vehicle.contexts.map((type) => t(`contexts.${type}`)).join(", ");
  return (
    <Card>
      <div className="row-actions" style={{ justifyContent: "flex-start" }}>
        <button
          type="button"
          className="secondary small-button"
          disabled={warehouses.length === 0}
          onClick={() => {
            setTarget(warehouses.length === 1 ? (warehouses[0]?.id ?? "") : "");
            setAsking(true);
          }}
        >
          {t("vehicles.transfer_button")}
        </button>
        <Info text={t("vehicles.transfer_text")} />
      </div>
      {warehouses.length === 0 && locations.data ? (
        <p className="muted small">{t("vehicles.transfer_no_warehouse")}</p>
      ) : null}
      {asking ? (
        <Modal title={`${t("vehicles.transfer_button")}: ${vehicle.name}`} onClose={() => setAsking(false)}>
          <Field label={t("vehicles.transfer_target")}>
            <select value={target} onChange={(e) => setTarget(e.target.value)}>
              <option value="">—</option>
              {warehouses.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.name}
                </option>
              ))}
            </select>
          </Field>
          {used ? (
            <p className="muted small" data-testid="transfer-used">
              {t("vehicles.transfer_used", { contexts: used })}
            </p>
          ) : null}
          <ErrorMessage error={transfer.error} />
          <div className="actions">
            <button
              type="button"
              disabled={!target || transfer.pending}
              onClick={async () => {
                if ((await transfer.run({ context_id: target, expected_version: vehicle.version })) !== null) {
                  setAsking(false);
                  await client.invalidateQueries({ queryKey: ["vehicle", company.public_id, vehicle.id] });
                  await client.invalidateQueries({ queryKey: ["vehicles", company.public_id] });
                }
              }}
            >
              {t("vehicles.transfer_button")}
            </button>
          </div>
        </Modal>
      ) : null}
    </Card>
  );
}

/** Tariffs assigned to this vehicle with their terms. */
/** The cost of acquisition of an own vehicle, for its payback (§ 21.4.2; decision О-3). */
