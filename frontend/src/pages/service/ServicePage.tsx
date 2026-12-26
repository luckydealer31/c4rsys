import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useSearchParams } from "react-router";

import type { QueueJob } from "../../api/types";
import { useCommand } from "../../api/useCommand";
import { Card, ErrorMessage, FilterTabs, Loading } from "../../components/ui";
import { companyPath, useCan, useCompany } from "../../layout/CompanyShell";
import { SectionTabs } from "../../layout/SectionTabs";
import { InSubBar, SubBar } from "../../layout/SubBar";
import { SectionSearch } from "../search/SearchPage";
import { useFirstTab } from "../../layout/tabOrder";
import { useLocations } from "../settings/LocationsPage";
import { mayTrips, TripsView } from "../trips/TripsPage";
import { ScheduleTab } from "../vehicles/SchedulePage";
import { ServiceCatalog } from "./Catalog";
import { FindingsList } from "./Findings";
import { IntakeWindow } from "./IntakeWindow";
import { useBoardFacts } from "./OperationBoard";
import { OperationTable } from "./OperationList";
import { useOperationSearch } from "./operationSearch";
import { MaintenanceDue } from "./MaintenanceDue";
import { MyWorks } from "./MyWorks";
import { PostSchedule } from "./PostSchedule";
import { ServiceSettings } from "./ServiceSettings";
import {
  OPERATION_KEYS,
  serviceLocations,
  useServiceOperations,
  useServiceQueue,
} from "./hooks";

/** The tabs of «Service» (customer's decisions of 13.12.2026 and 25.12.2026): the operations; the
 * schedule of the posts, which was «Repair zones» — its key stays, so the order of the tabs its
 * users have put and the old addresses stay too; the catalogs; the settings. */
type ServiceTab = "my" | "work" | "zones" | "catalog" | "settings" | "schedule" | "trips";

/** A company without rental has the schedule and the trips here (decision of 14.11.2026): with
 * rental they are tabs of «Rental». */
export function ServicePage() {
  const { t } = useTranslation();
  const company = useCompany();
  const can = useCan();
  const [params, setParams] = useSearchParams();
  // The works of the employee (customer's decision of 26.12.2026): a mechanic opens the section on
  // them. Who also arranges the service has them after the operations and the schedule.
  const my: ServiceTab[] = can("service.work") ? ["my"] : [];
  const arranges = can("service.create");
  const own: ServiceTab[] = [
    ...(arranges ? [] : my),
    "work",
    "zones",
    ...(arranges ? my : []),
    ...(can("service.view") || can("service.catalog") ? (["catalog"] as ServiceTab[]) : []),
    ...(can("service.policy.manage") ? (["settings"] as ServiceTab[]) : []),
  ];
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
        tabs={tabs.map((key) => ({ key, text: t(key === "trips" ? "vehicles.view_trips" : `service.tab_${key}`) }))}
        onSelect={(key) => setParams({ tab: key })}
        end={
          <div className="section-end">
            <SectionSearch compact value={q} onSearch={setQ} />
          </div>
        }
      />
      <SubBar>
      {tab === "work" || tab === "zones" ? <Begin /> : null}
      {tab === "my" ? <MyWorks q={q} /> : null}
      {tab === "work" ? <ServiceWork q={q} /> : null}
      {tab === "zones" ? <PostSchedule q={q} /> : null}
      {tab === "catalog" ? <ServiceCatalog q={q} /> : null}
      {tab === "settings" ? <ServiceSettings q={q} /> : null}
      {tab === "schedule" ? <ScheduleTab q={q} /> : null}
      {tab === "trips" ? <TripsView q={q} /> : null}
      </SubBar>
    </div>
  );
}

/** The buttons that begin an operation stand at the right, under the search of the section, as
 * the buttons of the other sections do (customer's decision of 13.12.2026), all of one look
 * (customer's remark of 25.12.2026). */
function Begin() {
  const { t } = useTranslation();
  const company = useCompany();
  const can = useCan();
  const [taking, setTaking] = useState(false);
  if (!can("service.create")) return null;
  return (
    <>
      <InSubBar end>
        <div className="section-actions" role="group" aria-label={t("vehicles.actions_title")}>
          {/* The vehicle is at the gate: found by its plate and accepted (decision of 25.12.2026). */}
          {can("service.accept") ? (
            <button type="button" className="secondary" onClick={() => setTaking(true)}>
              {t("service.accept")}
            </button>
          ) : null}
          <Link className="button secondary" to={companyPath(company, "/service/operations/new")}>
            {t("service.new_operation")}
          </Link>
        </div>
      </InSubBar>
      {taking ? <IntakeWindow onClose={() => setTaking(false)} /> : null}
    </>
  );
}

/** What of the operations is listed. The current ones are those not finished — the planned and
 * those in the service; they are not mixed with the finished ones, which only grow in number. */
const SHOWN = ["current", "planned", "in_service", "finished"] as const;
type Shown = (typeof SHOWN)[number];

/** The working list of the operations. What is in the service now is looked at on the dashboard
 * «Service» (customer's decision of 26.12.2026). */
function ServiceWork({ q }: { q: string }) {
  const { t } = useTranslation();
  const can = useCan();
  const locations = useLocations();
  // The choice stands in the address, so «Back» returns to it.
  const [params, setParams] = useSearchParams();
  const shown = SHOWN.find((key) => key === params.get("show")) ?? "current";
  const finished = shown === "finished";
  const operations = useServiceOperations(finished ? "finished=1" : "active=1");
  const facts = useBoardFacts(true, false);
  const fits = useOperationSearch(q, facts);
  const listed = (operations.data?.operations ?? []).filter(
    (op) => finished || shown === "current" || (shown === "planned") === (op.state === "planned"),
  );
  const found = listed.filter(fits);
  const places = serviceLocations(locations.data?.locations);
  return (
    <>
      <InSubBar>
        <div className="tabs-bar">
          <FilterTabs
            label={t("service.operations")}
            items={SHOWN.map((key): [Shown, string] => [key, t(`service.show_${key}`)])}
            value={shown}
            onChange={(key) => setParams({ tab: "work", ...(key === "current" ? {} : { show: key }) })}
          />
        </div>
      </InSubBar>
      {places.length === 0 && locations.data ? <p className="muted">{t("service.no_locations")}</p> : null}
      <Card>
        {locations.isLoading || operations.isLoading ? <Loading /> : null}
        {operations.data && listed.length === 0 ? <p className="muted">{t("service.no_operations")}</p> : null}
        {listed.length > 0 && found.length === 0 ? <p className="muted">{t("rentals.none_found")}</p> : null}
        {found.length ? <OperationTable items={found} facts={facts} finished={finished} /> : null}
      </Card>
      {/* What waits for somebody to begin it stands under the operations in hand. */}
      {finished ? null : (
        <>
          {can("service.work") ? <Queue /> : null}
          <FindingsList q={q} />
          {can("vehicle.view") ? <MaintenanceDue /> : null}
        </>
      )}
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
