import { useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";

import type { MyVehicle, MyWork } from "../../api/types";
import { useCommand } from "../../api/useCommand";
import { ErrorMessage, Loading, Modal } from "../../components/ui";
import { companyPath, useCompany } from "../../layout/CompanyShell";
import { isMini } from "../../mini";
import { formatMoment } from "../../time";
import { useLocations } from "../settings/LocationsPage";
import { FindingWindow } from "./Findings";
import { serviceLocations, useHeld, useMyWorks, useOperationRefresh, zoneOf, type OperationAnswer } from "./hooks";
import { foundVehicles, isLate, knownReading, waitsFor } from "./mechanic";
import { JobForm, type FormJob } from "./OperationJobs";
import { WaitLines } from "./Waits";
import { WorkPhotos } from "./WorkPhotos";

/** The screen of a mechanic, first of all on a phone (customer's decisions of 26.12.2026): their
 * works by the vehicle — «Start», «Done», «Found a problem» with a photo, then the free ones they
 * may take and what is finished today. No prices and no client here, whoever looks. The look is a
 * PROPOSAL (agent). */
export function MyWorks({ q = "" }: { q?: string }) {
  const { t } = useTranslation();
  const works = useMyWorks();
  if (!works.data) return works.error ? <ErrorMessage error={works.error} /> : <Loading />;
  const mine = foundVehicles(works.data.mine, q);
  const free = foundVehicles(works.data.free, q);
  const finished = foundVehicles(works.data.finished, q);
  const nothing = q.trim() && !mine.length && !free.length && !finished.length;
  return (
    <div className="my-works" data-testid="my-works">
      {nothing ? <p className="muted">{t("rentals.none_found")}</p> : null}
      {mine.length === 0 && !q.trim() ? <p className="muted">{t(free.length ? "service.my_none_take" : "service.my_none")}</p> : null}
      <Group testid="my-mine" vehicles={mine} kind="mine" />
      {free.length ? (
        <>
          <h2>{t("service.queue")}</h2>
          <Group testid="my-free" vehicles={free} kind="free" />
        </>
      ) : null}
      {finished.length ? (
        <>
          <h2>{t("service.my_finished")}</h2>
          <Group testid="my-finished" vehicles={finished} kind="finished" />
        </>
      ) : null}
    </div>
  );
}

type Kind = "mine" | "free" | "finished";

function Group({ vehicles, kind, testid }: { vehicles: MyVehicle[]; kind: Kind; testid: string }) {
  if (vehicles.length === 0) return null;
  return (
    <div className="my-vehicles" data-testid={testid}>
      {vehicles.map((v) => (
        <Vehicle key={v.id} vehicle={v} kind={kind} />
      ))}
    </div>
  );
}

type Shown = "finding" | { mode: "complete" | "terminate"; work: string };

function Vehicle({ vehicle, kind }: { vehicle: MyVehicle; kind: Kind }) {
  const { t, i18n } = useTranslation();
  const company = useCompany();
  const locations = useLocations();
  const [shown, setShown] = useState<Shown | null>(null);
  const [now] = useState(() => new Date());
  const close = () => setShown(null);
  const location = locations.data?.locations.find((l) => l.id === vehicle.location_id);
  const several = serviceLocations(locations.data?.locations).length > 1;
  const zone = zoneOf(location, company);
  const when = (value: string | null) => (value ? formatMoment(value, zone, i18n.language) : "");
  const place = [
    // The name of a vehicle may be made with its plate (§ 8.1.10): it is not written twice.
    vehicle.vehicle_name.includes(vehicle.plate) ? "" : vehicle.plate,
    several ? location?.name : "",
    vehicle.post_name,
  ].filter(Boolean);
  const moment =
    kind === "finished"
      ? ""
      : vehicle.state === "planned"
        ? vehicle.planned_start && t("service.board_start", { at: when(vehicle.planned_start) })
        : vehicle.planned_end && t("service.board_due", { at: when(vehicle.planned_end) });
  const late = kind !== "finished" && vehicle.state !== "planned" && isLate(vehicle, now);
  const chosen = typeof shown === "object" && shown ? vehicle.jobs.find((w) => w.id === shown.work) : undefined;
  const mode = typeof shown === "object" && shown ? shown.mode : null;
  return (
    <article className="card my-vehicle" data-testid="my-vehicle">
      <header>
        <div className="my-vehicle-head">
          <strong>{vehicle.vehicle_name}</strong>
          <span className="muted">№ {vehicle.number}</span>
        </div>
        {place.length ? <div>{place.join(" · ")}</div> : null}
        {kind !== "finished" ? <div className="muted">{vehicle.reason}</div> : null}
        {moment || late || (kind !== "finished" && vehicle.findings) ? (
          <div className="my-marks">
            {moment ? <span className="muted">{moment}</span> : null}
            {late ? <span className="badge danger">{t("service.board_overdue")}</span> : null}
            {kind !== "finished" && vehicle.findings ? <span className="badge warn">{t("findings.board", { n: vehicle.findings })}</span> : null}
          </div>
        ) : null}
        {kind !== "finished" && vehicle.waits.length ? (
          <div className="wait-lines">
            <WaitLines waits={vehicle.waits} />
          </div>
        ) : null}
      </header>
      {vehicle.jobs.map((work) => (
        <Work key={work.id} vehicle={vehicle} work={work} kind={kind} when={when} onOpen={(next) => setShown({ mode: next, work: work.id })} />
      ))}
      {kind !== "finished" ? (
        <footer>
          {kind === "mine" ? (
            <button type="button" className="secondary" onClick={() => setShown("finding")}>
              {t("service.my_problem")}
            </button>
          ) : null}
          {/* The window of the bot opens this page alone. */}
          {isMini() ? null : <Link to={companyPath(company, `/service/operations/${vehicle.id}`)}>{t("service.my_open")}</Link>}
        </footer>
      ) : null}
      {shown === "finding" ? <FindingWindow vehicleId={vehicle.vehicle_card_id} operationId={vehicle.id} onClose={close} /> : null}
      {chosen && mode ? (
        <Modal roomy title={`${t(mode === "complete" ? "service.my_done" : "service.terminate_job")}: ${chosen.name}`} onClose={close}>
          <JobForm
            whenRead
            mode={mode}
            vehicleCardId={vehicle.vehicle_card_id}
            acceptedAt={vehicle.accepted_at}
            job={formJob(chosen)}
            zone={zone}
            prices={false}
            reading={{
              value: knownReading(vehicle),
              hint: vehicle.odometer
                ? t("service.my_last_odometer", {
                    value: Number(vehicle.odometer.value).toLocaleString(i18n.language),
                    unit: t(`vehicles.unit_${vehicle.odometer_unit}`),
                    at: when(vehicle.odometer.measured_at),
                  })
                : undefined,
            }}
            said={mode === "complete" ? "service.my_done" : undefined}
            onDone={close}
          />
        </Modal>
      ) : null}
    </article>
  );
}

/** The works of a mechanic are the company's own, never a contractor's (§ 16.6.2), and come
 * without a price. */
function formJob(work: MyWork): FormJob {
  return { ...work, odometer: null, price: null, currency: "", executor_id: null, contractor_id: null, contractor_cost: null };
}

function Work({
  vehicle,
  work,
  kind,
  when,
  onOpen,
}: {
  vehicle: MyVehicle;
  work: MyWork;
  kind: Kind;
  when: (value: string | null) => string;
  onOpen: (mode: "complete" | "terminate") => void;
}) {
  const { t } = useTranslation();
  const company = useCompany();
  const refresh = useOperationRefresh();
  const jobs = `/c/${company.public_id}/service/jobs/${work.id}`;
  const [held, hold] = useHeld();
  const start = useCommand<Record<string, unknown>, OperationAnswer>(`${jobs}/start`);
  const take = useCommand<Record<string, unknown>, OperationAnswer>(`${jobs}/take`);
  const waits = waitsFor(vehicle, work);
  const now = (command: typeof start) => () =>
    void command.run({ expected_version: work.version }).then((done) => (done ? hold(refresh(done)) : undefined));
  const parts = work.parts.filter((p) => p.state !== "removed");

  let actions: ReactNode = null;
  if (kind === "free") {
    actions = (
      <button type="button" className="secondary" disabled={take.pending || held} onClick={now(take)}>
        {t("service.take")}
      </button>
    );
  } else if (kind === "mine" && vehicle.may_work && work.state === "in_progress") {
    actions = (
      <>
        <button type="button" onClick={() => onOpen("complete")}>
          {t("service.my_done")}
        </button>
        <button type="button" className="secondary" onClick={() => onOpen("terminate")}>
          {t("service.terminate_job")}
        </button>
      </>
    );
  } else if (kind === "mine" && vehicle.may_work && !waits) {
    // One tap: the time is that of the server.
    actions = (
      <button type="button" disabled={start.pending || held} onClick={now(start)}>
        {t("service.start")}
      </button>
    );
  }
  return (
    <section className="my-work" data-testid="my-work" data-state={work.state}>
      <div>
        <span className="my-work-name">{work.name}</span>{" "}
        {work.state === "terminated" ? <span className="badge">{t("service.job_terminated")}</span> : null}
        {work.awaiting_client ? <span className="badge warn">{t("service.board_awaiting_client")}</span> : null}
      </div>
      {work.state === "in_progress" ? <div className="muted small">{t("service.my_started", { at: when(work.actual_start) })}</div> : null}
      {kind === "finished" ? <div className="muted small">{when(work.actual_end)}</div> : null}
      {kind === "mine" && waits === "vehicle" ? <div className="muted small">{t("service.my_not_accepted")}</div> : null}
      {parts.length ? (
        <ul className="my-parts">
          {parts.map((p) => (
            <li key={p.id}>
              {[p.item_name, p.label, `${Number(p.quantity)} ${t(`warehouse.unit_short_${p.unit}`)}`].filter(Boolean).join(" · ")}
              {p.state === "planned" ? <span className="muted"> — {t("service.my_part_planned")}</span> : null}
            </li>
          ))}
        </ul>
      ) : null}
      {kind === "finished" && (work.comment || work.end_reason) ? (
        <div className="small">{[work.end_reason, work.comment].filter(Boolean).join(" · ")}</div>
      ) : null}
      <WorkPhotos photos={work.photos} />
      {actions ? <div className="my-actions">{actions}</div> : null}
      <ErrorMessage error={start.error ?? take.error} />
    </section>
  );
}
