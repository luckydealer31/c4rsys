import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useSearchParams } from "react-router";

import { useApi } from "../../api/queries";
import type { MaintenanceRule, QueueJob, ServiceOperation } from "../../api/types";
import { useCommand } from "../../api/useCommand";
import { Card, ErrorMessage, FilterTabs, Loading } from "../../components/ui";
import { companyPath, useCan, useCompany } from "../../layout/CompanyShell";
import { useColumns } from "../../components/columns";
import { SectionTabs } from "../../layout/SectionTabs";
import { InSubBar, SubBar } from "../../layout/SubBar";
import { SectionSearch } from "../search/SearchPage";
import { useTagMatch } from "../tags/Tags";
import { useFirstTab } from "../../layout/tabOrder";
import { formatMoment } from "../../time";
import { useLocations } from "../settings/LocationsPage";
import { mayTrips, TripsView } from "../trips/TripsPage";
import { ScheduleTab } from "../vehicles/SchedulePage";
import { ServiceCatalog } from "./Catalog";
import { IntakeWindow } from "./IntakeWindow";
import { OperationBoard, useBoardFacts } from "./OperationBoard";
import { PostSchedule } from "./PostSchedule";
import { dueText } from "./VehicleService";
import { executorsOf } from "./board";
import {
  FINAL_STATES,
  HOLDING_STATES,
  OPERATION_KEYS,
  serviceLocations,
  useServiceOperations,
  useServicePosts,
  useServiceQueue,
  zoneOf,
} from "./hooks";

/** The «Service» section by service location: posts, the general zone and planned operations
 * (§ 16.3), the queue of free works for a mechanic (§ 23.2.4; decision С-7), all operations. */
type ServiceTab = "work" | "zones" | "catalog" | "schedule" | "trips";

/** A company without rental has the schedule and the trips here (decision of 14.11.2026): with
 * rental they are tabs of «Rental». */
export function ServicePage() {
  const { t } = useTranslation();
  const company = useCompany();
  const can = useCan();
  const [params, setParams] = useSearchParams();
  // The tabs of the section (customer's decision of 13.12.2026): the service operations, the
  // repair zones — the posts and the general zone of every service location — and the catalog
  // of works.
  const own: ServiceTab[] = ["work", "zones", ...(can("service.view") || can("service.catalog") ? (["catalog"] as ServiceTab[]) : [])];
  const tabs: ServiceTab[] = company.context_types.includes("rental")
    ? own
    : [...own, "schedule", ...(mayTrips(can) ? (["trips"] as ServiceTab[]) : [])];
  const firstTab = useFirstTab("service");
  const tab = tabs.find((key) => key === params.get("tab")) ?? firstTab(tabs) ?? "work";
  // One search for the section, in the line of its tabs, on every tab (customer's decision of
  // 13.12.2026).
  const [q, setQ] = useState("");
  return (
    <div className="page full">
      {/* No heading on the screen: the menu says where one is (customer's decision of 13.12.2026). */}
      <h1 className="sr-only">{t("nav.service")}</h1>
      <SectionTabs
        section="service"
        current={tab}
        tabs={tabs.map((key) => ({
          key,
          text: t(key === "catalog" ? "service.catalog" : key === "work" || key === "zones" ? `service.tab_${key}` : `vehicles.view_${key}`),
        }))}
        onSelect={(key) => setParams({ tab: key })}
        end={
          <div className="section-end">
            <SectionSearch compact value={q} onSearch={setQ} />
          </div>
        }
      />
      <SubBar>
      {tab === "work" || tab === "zones" ? <ServiceWork q={q} zones={tab === "zones"} /> : null}
      {tab === "catalog" ? <ServiceCatalog q={q} /> : null}
      {tab === "schedule" ? <ScheduleTab q={q} /> : null}
      {tab === "trips" ? <TripsView q={q} /> : null}
      </SubBar>
    </div>
  );
}

/** The service operations, or — `zones` — the repair zones: where the vehicles in service stand. */
function ServiceWork({ q, zones }: { q: string; zones: boolean }) {
  const { t } = useTranslation();
  const company = useCompany();
  const can = useCan();
  const locations = useLocations();
  const [all, setAll] = useState(false);
  const [taking, setTaking] = useState(false);
  // The operations as a board or as a list (customer's decision of 23.12.2026). The board comes
  // first — PROPOSAL (agent); the choice stands in the address, so «Back» returns to it.
  const [params, setParams] = useSearchParams();
  const board = !zones && params.get("view") !== "list";
  // The repair zones as they are now, or the schedule of their posts (customer's decision of
  // 25.12.2026). «Now» stays first — PROPOSAL (agent).
  const planned = zones && params.get("view") === "schedule";
  const operations = useServiceOperations(board ? "board=1" : all ? "" : "active=1");
  const facts = useBoardFacts(board);
  // The search of the section (customer's decision of 17.11.2026): by what a row shows and by a tag.
  const tagged = useTagMatch("service_operation");
  const needle = q.trim().toLowerCase();
  const found = (operations.data?.operations ?? []).filter(
    (op) =>
      !needle ||
      [
        op.number,
        op.vehicle_name,
        op.reason,
        op.order_number,
        op.post_name,
        // What only a card of the board shows.
        ...(board ? [facts.plateOf(op), facts.clientOf(op), op.counterparty_name, ...executorsOf(op)] : []),
      ].some((word) => word !== null && word !== undefined && String(word).toLowerCase().includes(needle)) ||
      tagged(op.id, q),
  );
  const places = serviceLocations(locations.data?.locations);
  return (
    <>
      {/* The button that begins an operation stands at the right, under the search of the
          section, as the buttons of the other sections do (customer's decision of 13.12.2026). */}
      {can("service.create") ? (
        <InSubBar end>
        <div className="section-actions" role="group" aria-label={t("vehicles.actions_title")}>
          {/* The vehicle is at the gate: found by its plate and accepted (decision of 25.12.2026). */}
          {can("service.accept") ? (
            <button type="button" onClick={() => setTaking(true)}>
              {t("service.accept")}
            </button>
          ) : null}
          <Link className="button secondary" to={companyPath(company, "/service/operations/new")}>
            {t("service.new_operation")}
          </Link>
        </div>
        </InSubBar>
      ) : null}
      {taking ? <IntakeWindow onClose={() => setTaking(false)} /> : null}
      {zones ? (
        <InSubBar>
          <div className="tabs-bar">
            <FilterTabs
              label={t("service.view")}
              items={[
                ["now", t("service.view_now")],
                ["schedule", t("service.view_schedule")],
              ]}
              value={planned ? "schedule" : "now"}
              onChange={(view) => setParams({ tab: "zones", view })}
            />
          </div>
        </InSubBar>
      ) : (
        <InSubBar>
          <div className="tabs-bar">
            <FilterTabs
              label={t("service.view")}
              items={[
                ["board", t("service.view_board")],
                ["list", t("service.view_list")],
              ]}
              value={board ? "board" : "list"}
              onChange={(view) => setParams({ tab: "work", view })}
            />
          </div>
        </InSubBar>
      )}
      {locations.isLoading || operations.isLoading ? <Loading /> : null}
      {places.length === 0 && locations.data ? <p className="muted">{t("service.no_locations")}</p> : null}
      {planned ? (
        <PostSchedule places={places} q={q} />
      ) : zones ? (
        places.map((l) => <Board key={l.id} locationId={l.id} name={l.name} operations={found} />)
      ) : board ? (
        <>
          {operations.data ? <OperationBoard items={found} facts={facts} /> : null}
          {can("service.work") ? <Queue /> : null}
          {can("vehicle.view") ? <MaintenanceDue /> : null}
        </>
      ) : (
        <>
          {can("vehicle.view") ? <MaintenanceDue /> : null}
          {can("service.work") ? <Queue /> : null}
          <Card>
            <div className="list-bar">
              <label className="small">
                <input type="checkbox" checked={all} onChange={() => setAll(!all)} /> {t("service.show_finished")}
              </label>
            </div>
            <OperationTable items={found} heads />
          </Card>
        </>
      )}
    </>
  );
}

function Board({ locationId, name, operations }: { locationId: string; name: string; operations: ServiceOperation[] }) {
  const { t } = useTranslation();
  const posts = useServicePosts();
  const here = operations.filter((o) => o.location_id === locationId);
  const held = here.filter((o) => HOLDING_STATES.includes(o.state));
  const planned = here.filter((o) => o.state === "planned");
  const active = (posts.data?.posts ?? []).filter((p) => p.location_id === locationId && p.state === "active");
  return (
    <Card title={`${t("contexts.service")} — ${name}`}>
      <div className="tiles">
        {active.map((p) => {
          const on = held.find((o) => o.post_id === p.id);
          return (
            <div key={p.id} className="list-link">
              <strong>{p.name}</strong>
              <div className="small">{on ? <OperationLink op={on} /> : <span className="muted">{t("service.post_free")}</span>}</div>
            </div>
          );
        })}
        <div className="list-link">
          <strong>{t("service.general_zone")}</strong>
          {held.filter((o) => !o.post_id).length === 0 ? <div className="muted small">{t("service.zone_empty")}</div> : null}
          {held
            .filter((o) => !o.post_id)
            .map((o) => (
              <div key={o.id} className="small">
                <OperationLink op={o} />
              </div>
            ))}
        </div>
      </div>
      {planned.length ? (
        <>
          <h3 style={{ marginTop: 12 }}>{t("service.planned")}</h3>
          <OperationTable items={planned} />
        </>
      ) : null}
    </Card>
  );
}

function OperationLink({ op }: { op: ServiceOperation }) {
  const { t } = useTranslation();
  const company = useCompany();
  return (
    <Link to={companyPath(company, `/service/operations/${op.id}`)}>
      № {op.number} · {op.vehicle_name ?? "—"} · {t(`service.state_${op.state}`)}
    </Link>
  );
}

/** `heads` — the list of the section: a table with headings whose columns are its user's own
 * (customer's decision of 13.12.2026); the short list of a repair zone has none. */
function OperationTable({ items, heads = false }: { items: ServiceOperation[]; heads?: boolean }) {
  const { t, i18n } = useTranslation();
  const company = useCompany();
  const locations = useLocations();
  const cols = useColumns("service_operations");
  if (items.length === 0) return <p className="muted">{t("service.no_operations")}</p>;
  return (
    <>
    {heads ? cols.button : null}
    <table ref={heads ? cols.ref : undefined}>
      {heads ? (
        <thead>
          <tr>
            <th data-col="number" data-lock="">
              {t("rentals.number_column")}
            </th>
            <th data-col="vehicle">{t("service.vehicle")}</th>
            <th data-col="reason">{t("service.reason")}</th>
            <th data-col="start">{t("trips.planned_start")}</th>
            <th data-col="state">{t("orders.state")}</th>
            <th data-col="order">{t("orders.order")}</th>
          </tr>
        </thead>
      ) : null}
      <tbody>
        {items.map((op) => {
          const location = locations.data?.locations.find((l) => l.id === op.location_id);
          const zone = zoneOf(location, company);
          return (
            <tr key={op.id}>
              <td>
                <Link to={companyPath(company, `/service/operations/${op.id}`)}>№ {op.number}</Link>
              </td>
              <td>{op.vehicle_name ?? "—"}</td>
              <td>{op.reason}</td>
              <td className="small">
                {op.planned_start ? formatMoment(op.planned_start, zone, i18n.language) : "—"}
                {op.post_name ? ` · ${op.post_name}` : ""}
              </td>
              <td>
                <span className={`badge ${FINAL_STATES.includes(op.state) ? "" : "warn"}`}>{t(`service.state_${op.state}`)}</span>
              </td>
              <td>
                <Link to={companyPath(company, `/orders/${op.order_id}`)}>
                  {t("service.order_number", { number: op.order_number })}
                </Link>
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
    </>
  );
}

/** Free works of the employee's locations; «Take» makes them the executor (decision С-7). */
function Queue() {
  const { t } = useTranslation();
  const company = useCompany();
  const queue = useServiceQueue();
  const jobs = queue.data?.jobs ?? [];
  return (
    <Card title={t("service.queue")}>
      {queue.isLoading ? <Loading /> : null}
      {queue.data && jobs.length === 0 ? <p className="muted">{t("service.queue_empty")}</p> : null}
      {jobs.length ? (
        <table>
          <tbody>
            {jobs.map((job) => (
              <QueueRow key={job.id} job={job} path={companyPath(company, `/service/operations/${job.operation_id}`)} />
            ))}
          </tbody>
        </table>
      ) : null}
    </Card>
  );
}

function QueueRow({ job, path }: { job: QueueJob; path: string }) {
  const { t } = useTranslation();
  const company = useCompany();
  const queryClient = useQueryClient();
  const take = useCommand<Record<string, unknown>, unknown>(`/c/${company.public_id}/service/jobs/${job.id}/take`);
  return (
    <tr>
      <td>
        <Link to={path}>№ {job.operation_number}</Link>
      </td>
      <td>{job.vehicle_name ?? "—"}</td>
      <td>{job.name}</td>
      <td>
        <button
          type="button"
          className="secondary small"
          disabled={take.pending}
          onClick={() =>
            void take.run({ expected_version: job.version }).then(async (r) => {
              if (r) for (const k of OPERATION_KEYS) await queryClient.invalidateQueries({ queryKey: [k] });
            })
          }
        >
          {t("service.take")}
        </button>
        <ErrorMessage error={take.error} />
      </td>
    </tr>
  );
}

/** Vehicles whose maintenance is required or soon; it does not block a rental (§ 9.1.13). */
function MaintenanceDue() {
  const { t } = useTranslation();
  const company = useCompany();
  const due = useApi<{ due: (MaintenanceRule & { vehicle_name: string; unit: string })[] }>(
    ["maintenance-due", company.public_id],
    `/c/${company.public_id}/service/maintenance-due`,
  );
  const items = due.data?.due ?? [];
  if (items.length === 0) return null;
  return (
    <Card title={t("service.maintenance_due")}>
      <table>
        <tbody>
          {items.map((r) => (
            <tr key={r.id}>
              <td>
                <Link to={companyPath(company, `/vehicles/${r.vehicle_card_id}`)}>{r.vehicle_name}</Link>
              </td>
              <td>{r.name}</td>
              <td>
                <span className="badge warn">{t(`service.rule_${r.status.state}`)}</span>
              </td>
              <td className="small">{dueText(r, r.unit, t)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </Card>
  );
}
