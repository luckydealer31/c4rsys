import { useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";

import { useApi } from "../../api/queries";
import type { IntakeVehicle, ServiceFinding, ServiceOperation } from "../../api/types";
import { useCommand } from "../../api/useCommand";
import { Card, ErrorMessage, Field, FilterTabs, IconButton, Modal } from "../../components/ui";
import { companyPath, useCan, useCompany } from "../../layout/CompanyShell";
import { formatMoment } from "../../time";
import { PhotoInput, PhotoThumb } from "../inspections/Media";
import { byVehicle, CLIENT_DECLINED, isOver, isUndecided, openJobs, URGENCIES, URGENCY_BADGE } from "./findingRules";
import { FINDING_KEYS, FINAL_STATES, useHeld, useServiceWorks, zoneOf } from "./hooks";
import { WorkOptions } from "./WorkSets";

/** What is wrong with a vehicle, noticed by an employee (customer's decisions of 25–26.12.2026):
 * recorded with photos in the service or in the card of the vehicle; the manager adds a work,
 * puts it off or closes it. The look is a PROPOSAL (agent). */

const PHOTOS_MAX = 10;

/** What a decision on a finding changes is read again; until then its button is held: the answer
 * brings the finding alone, and a second press would write the same down once more. */
function useFindingRefresh() {
  const queryClient = useQueryClient();
  const [held, hold] = useHeld();
  return { held, refresh: () => hold(Promise.all(FINDING_KEYS.map((key) => queryClient.invalidateQueries({ queryKey: [key] })))) };
}

function useFindingCommand(finding: ServiceFinding, action = "", method: "POST" | "PATCH" = "POST") {
  const company = useCompany();
  return useCommand<Record<string, unknown>, { finding: ServiceFinding }>(
    `/c/${company.public_id}/service/findings/${finding.id}${action ? `/${action}` : ""}`,
    method,
  );
}

function useMayRecord() {
  const can = useCan();
  return can("service.work") || can("service.create") || can("inspection.create");
}

/** The findings of the vehicle in the card of an operation: noticed here, put right here, and —
 * while it goes on — what the vehicle came with. */
export function OperationFindings({ op }: { op: ServiceOperation }) {
  const { t } = useTranslation();
  const final = FINAL_STATES.includes(op.state);
  const mayRecord = useMayRecord() && !final;
  const findings = op.findings ?? [];
  if (!mayRecord && findings.length === 0) return null;
  return (
    <FindingsBlock
      findings={findings}
      vehicleId={op.vehicle_card_id}
      op={final ? undefined : op}
      mayRecord={mayRecord}
      empty={t("findings.none")}
    />
  );
}

/** The same in the card of the vehicle: everything that was ever noticed on it. */
export function VehicleFindings({ vehicleId, active }: { vehicleId: string; active: boolean }) {
  const { t } = useTranslation();
  const company = useCompany();
  const mayRecord = useMayRecord() && active;
  const query = useApi<{ findings: ServiceFinding[] }>(
    ["service-vehicle-findings", company.public_id, vehicleId],
    `/c/${company.public_id}/service/vehicles/${vehicleId}/findings`,
  );
  if (!query.data) return query.error ? <ErrorMessage error={query.error as never} /> : null;
  if (!mayRecord && query.data.findings.length === 0) return null;
  return (
    <FindingsBlock findings={query.data.findings} vehicleId={vehicleId} mayRecord={mayRecord} arrange={active} empty={t("findings.none")} />
  );
}

type Shown = "record" | { action: "edit" | "work" | "defer" | "close"; id: string };

function FindingsBlock({
  findings,
  vehicleId,
  op,
  mayRecord,
  arrange = false,
  empty,
}: {
  findings: ServiceFinding[];
  vehicleId: string;
  /** The operation the works go to. */
  op?: ServiceOperation;
  mayRecord: boolean;
  /** Without an operation: the way to a new one. */
  arrange?: boolean;
  empty: string;
}) {
  const { t } = useTranslation();
  const [shown, setShown] = useState<Shown | null>(null);
  const close = () => setShown(null);
  const chosen = typeof shown === "object" && shown ? findings.find((f) => f.id === shown.id) : undefined;
  const action = typeof shown === "object" && shown ? shown.action : null;
  const over = findings.filter(isOver);
  const row = (finding: ServiceFinding) => (
    <FindingRow
      key={finding.id}
      finding={finding}
      here={op?.id}
      arrange={arrange}
      mayEdit={mayRecord}
      onOpen={(next) => setShown({ action: next, id: finding.id })}
    />
  );
  return (
    <section className="card" data-testid="findings">
      <div className="order-contents-head">
        <h2>{t("findings.title")}</h2>
        {mayRecord ? (
          <div className="actions">
            <button type="button" className="secondary small" onClick={() => setShown("record")}>
              {t("findings.add")}
            </button>
          </div>
        ) : null}
      </div>
      {findings.length === over.length ? <p className="muted small">{empty}</p> : null}
      {findings.filter((f) => !isOver(f)).map(row)}
      {over.length ? (
        <details className="findings-over">
          <summary>{t("findings.over", { n: over.length })}</summary>
          {over.map(row)}
        </details>
      ) : null}
      {shown === "record" ? <FindingWindow vehicleId={vehicleId} operationId={op?.id} onClose={close} /> : null}
      {chosen && action === "edit" ? <FindingWindow vehicleId={vehicleId} finding={chosen} onClose={close} /> : null}
      {chosen && op && action === "work" ? <WorkWindow finding={chosen} op={op} onClose={close} /> : null}
      {chosen && (action === "defer" || action === "close") ? <DecisionWindow finding={chosen} action={action} onClose={close} /> : null}
    </section>
  );
}

/** What became of it, in words. */
function Outcome({ finding, here }: { finding: ServiceFinding; here?: string }) {
  const { t } = useTranslation();
  const company = useCompany();
  const { job, state } = finding;
  // The operation it was noticed in is named below.
  const place =
    job && job.operation_id !== here && job.operation_id !== finding.operation_id ? (
      <Link to={companyPath(company, `/service/operations/${job.operation_id}`)}>{t("findings.in_operation", { number: job.operation_number })}</Link>
    ) : null;
  const lines: ReactNode[] = [];
  if (job && (state === "in_work" || state === "fixed")) {
    lines.push(
      <span key="job">
        {t(`findings.job_${state}`, { work: job.name })} {place}
      </span>,
    );
    if (job.awaiting_client) lines.push(<span key="client" className="badge warn">{t("service.board_awaiting_client")}</span>);
  }
  if (job && (state === "deferred" || state === "closed")) {
    lines.push(
      <span key="dropped">
        {t(job.end_reason === CLIENT_DECLINED ? "findings.job_declined" : "findings.job_dropped", { work: job.name })} {place}
      </span>,
    );
  }
  if (finding.comment) lines.push(<span key="comment">{finding.comment}</span>);
  return lines.length ? <div className="small finding-outcome">{lines}</div> : null;
}

function FindingRow({
  finding,
  here,
  arrange,
  mayEdit,
  onOpen,
}: {
  finding: ServiceFinding;
  here?: string;
  arrange: boolean;
  mayEdit: boolean;
  onOpen: (action: "edit" | "work" | "defer" | "close") => void;
}) {
  const { t, i18n } = useTranslation();
  const company = useCompany();
  const can = useCan();
  const waits = isUndecided(finding);
  const decides = can("service.create");
  const when = formatMoment(finding.created_at, zoneOf(undefined, company), i18n.language);
  return (
    <article className="finding" data-testid="finding" data-state={finding.state}>
      <div className="finding-head">
        <span>
          <span className={isOver(finding) ? "badge" : URGENCY_BADGE[finding.urgency]}>{t(`findings.urgency_${finding.urgency}`)}</span>{" "}
          <span className={`badge ${finding.state === "fixed" ? "ok" : ""}`}>{t(`findings.state_${finding.state}`)}</span>
        </span>
        {mayEdit && waits ? <IconButton icon="edit" label={t("findings.edit")} onClick={() => onOpen("edit")} /> : null}
      </div>
      <div className="finding-text">{finding.description}</div>
      {finding.photos.length ? (
        <div className="media-row">
          {finding.photos.map((id) => (
            <PhotoThumb key={id} fileId={id} size={72} />
          ))}
        </div>
      ) : null}
      <Outcome finding={finding} here={here} />
      <div className="muted small">
        {[finding.recorded_by_name, when].filter(Boolean).join(", ")}
        {finding.operation_id && finding.operation_id !== here ? (
          <>
            {" · "}
            <Link to={companyPath(company, `/service/operations/${finding.operation_id}`)}>
              {t("findings.in_operation", { number: finding.operation_number })}
            </Link>
          </>
        ) : null}
      </div>
      {(waits && decides) || (!isOver(finding) && finding.urgency === "now") || (finding.state === "closed" && decides) ? (
        <div className="finding-actions">
          {waits && decides ? (
            <>
              {here ? (
                <button type="button" className="secondary small" onClick={() => onOpen("work")}>
                  {t("service.add_job")}
                </button>
              ) : arrange ? (
                <Arrange findings={[finding]} />
              ) : null}
              {finding.state === "new" ? (
                <button type="button" className="secondary small" onClick={() => onOpen("defer")}>
                  {t("findings.defer")}
                </button>
              ) : null}
              <button type="button" className="secondary small" onClick={() => onOpen("close")}>
                {t("findings.close")}
              </button>
            </>
          ) : null}
          {!isOver(finding) && finding.urgency === "now" ? <ForbidIssue finding={finding} /> : null}
          {finding.state === "closed" && decides ? <Reopen finding={finding} /> : null}
        </div>
      ) : null}
    </article>
  );
}

/** The service the vehicle has already, where the findings wait; without one — a new operation
 * with the findings as its reason. */
function Arrange({ findings }: { findings: ServiceFinding[] }) {
  const { t } = useTranslation();
  const company = useCompany();
  const can = useCan();
  const [first] = findings;
  if (!first) return null;
  if (first.open_operations?.length) {
    return (
      <>
        {first.open_operations.map((op) => (
          <Link key={op.id} className="small" to={companyPath(company, `/service/operations/${op.id}`)}>
            {t("service.arranged_as", { number: op.number, state: t(`service.state_${op.state}`).toLowerCase() })}
          </Link>
        ))}
      </>
    );
  }
  if (!can("service.create")) return null;
  const asked = new URLSearchParams({ vehicle: first.vehicle_card_id, reason: findings.map((f) => f.description).join("; ") });
  // An own or managed vehicle is served for the company itself (§ 16.6.8), as at the intake.
  if (first.vehicle_relation !== "client") asked.set("internal", "1");
  return (
    <Link className="button secondary small" to={companyPath(company, `/service/operations/new?${asked.toString()}`)}>
      {t("service.arrange")}
    </Link>
  );
}

/** The ban on the issue into a rental by one press (customer's decision of 26.12.2026): the
 * restriction of the vehicle (§ 8.8), lifted by hand in its card. */
function ForbidIssue({ finding }: { finding: ServiceFinding }) {
  const { t } = useTranslation();
  const company = useCompany();
  const can = useCan();
  const { held, refresh } = useFindingRefresh();
  const forbid = useCommand<Record<string, unknown>, unknown>(`/c/${company.public_id}/vehicles/${finding.vehicle_card_id}/restrictions`);
  if (finding.vehicle_relation === "client" || !company.context_types.includes("rental")) return null;
  if (finding.rental_forbidden) {
    return (
      <span className="small muted">
        {t("findings.forbidden")}{" "}
        <Link to={companyPath(company, `/vehicles/${finding.vehicle_card_id}?tab=settings`)}>{t("findings.forbidden_where")}</Link>
      </span>
    );
  }
  if (!can("vehicle.restriction.set")) return null;
  return (
    <>
      <button
        type="button"
        className="secondary small"
        disabled={forbid.pending || held}
        onClick={async () => {
          const done = await forbid.run({
            reason: "technical_fault",
            comment: finding.description,
            forbid_rental_issue: true,
            forbid_moves: false,
            forbidden_contexts: [],
          });
          if (done !== null) await refresh();
        }}
      >
        {t("findings.forbid")}
      </button>
      <ErrorMessage error={forbid.error} />
    </>
  );
}

function Reopen({ finding }: { finding: ServiceFinding }) {
  const { t } = useTranslation();
  const { held, refresh } = useFindingRefresh();
  const reopen = useFindingCommand(finding, "reopen");
  return (
    <>
      <button
        type="button"
        className="secondary small"
        disabled={reopen.pending || held}
        onClick={() => void reopen.run({ expected_version: finding.version }).then((r) => (r ? refresh() : undefined))}
      >
        {t("findings.reopen")}
      </button>
      <ErrorMessage error={reopen.error} />
    </>
  );
}

/** «A problem is found»: the words, how urgent it is and the photos — by the camera of the phone
 * or from the files. */
export function FindingWindow({
  vehicleId,
  operationId,
  finding,
  onClose,
}: {
  vehicleId: string;
  operationId?: string;
  finding?: ServiceFinding;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const company = useCompany();
  const { held, refresh } = useFindingRefresh();
  const [description, setDescription] = useState(finding?.description ?? "");
  const [urgency, setUrgency] = useState<ServiceFinding["urgency"] | "">(finding?.urgency ?? "");
  const [photos, setPhotos] = useState<string[]>(finding?.photos ?? []);
  const save = useCommand<Record<string, unknown>, { finding: ServiceFinding }>(
    `/c/${company.public_id}/service/${finding ? `findings/${finding.id}` : `vehicles/${vehicleId}/findings`}`,
    finding ? "PATCH" : "POST",
  );
  async function submit(event: FormEvent) {
    event.preventDefault();
    const body = { description, urgency, photos };
    const saved = await save.run(finding ? { ...body, expected_version: finding.version } : { ...body, operation_id: operationId ?? null });
    if (!saved) return;
    await refresh();
    onClose();
  }
  return (
    <Modal roomy title={t(finding ? "findings.edit" : "findings.add")} onClose={onClose}>
      <form className="stack" onSubmit={submit}>
        <Field label={t("findings.what")}>
          <textarea autoFocus rows={3} value={description} onChange={(e) => setDescription(e.target.value)} />
        </Field>
        <fieldset className="plain">
          <legend className="small muted">{t("findings.urgency")}</legend>
          <div className="finding-urgency">
            {URGENCIES.map((key) => (
              <label key={key} className={urgency === key ? "chosen" : undefined}>
                <input type="radio" name="urgency" checked={urgency === key} onChange={() => setUrgency(key)} />
                <span>
                  <strong>{t(`findings.urgency_${key}`)}</strong>
                  <small className="muted">{t(`findings.urgency_${key}_hint`)}</small>
                </span>
              </label>
            ))}
          </div>
        </fieldset>
        <div>
          {photos.length ? (
            <div className="media-row">
              {photos.map((id) => (
                <PhotoThumb key={id} fileId={id} onRemove={() => setPhotos(photos.filter((p) => p !== id))} />
              ))}
            </div>
          ) : null}
          <PhotoInput
            purpose="finding_photo"
            secondary
            disabled={photos.length >= PHOTOS_MAX}
            onUploaded={(file) => setPhotos((before) => [...before, file.id])}
          />
        </div>
        <ErrorMessage error={save.error} />
        <div className="actions">
          <button type="submit" disabled={save.pending || held || !description.trim() || !urgency}>
            {t("common.save")}
          </button>
        </div>
      </form>
    </Modal>
  );
}

/** A work for the finding: a new one of the catalog with its price, or one the operation has. */
function WorkWindow({ finding, op, onClose }: { finding: ServiceFinding; op: ServiceOperation; onClose: () => void }) {
  const { t } = useTranslation();
  const { held, refresh } = useFindingRefresh();
  const works = useServiceWorks();
  const add = useFindingCommand(finding, "work");
  const active = (works.data?.works ?? []).filter((w) => w.state === "active");
  const waiting = openJobs(op);
  // A work, or `job:` and a work of the operation.
  const [picked, setPicked] = useState("");
  async function submit(event: FormEvent) {
    event.preventDefault();
    const chosen = picked.startsWith("job:") ? { job_id: picked.slice(4) } : { work_id: picked };
    const done = await add.run({ ...chosen, operation_id: op.id, expected_version: finding.version });
    if (!done) return;
    await refresh();
    onClose();
  }
  return (
    <Modal centered title={t("service.add_job")} onClose={onClose}>
      <form className="stack" onSubmit={submit}>
        <p className="finding-text">{finding.description}</p>
        {works.data && active.length === 0 && waiting.length === 0 ? <p className="muted">{t("service.no_works")}</p> : null}
        <Field label={t("service.work")}>
          <select value={picked} onChange={(e) => setPicked(e.target.value)}>
            <option value="">—</option>
            {waiting.length ? (
              <optgroup label={t("findings.work_here")}>
                {waiting.map((job) => (
                  <option key={job.id} value={`job:${job.id}`}>
                    {job.name}
                  </option>
                ))}
              </optgroup>
            ) : null}
            <WorkOptions works={active} />
          </select>
        </Field>
        <ErrorMessage error={add.error} />
        <div className="actions">
          <button type="submit" disabled={add.pending || held || !picked}>
            {t("service.add")}
          </button>
        </div>
      </form>
    </Modal>
  );
}

function DecisionWindow({ finding, action, onClose }: { finding: ServiceFinding; action: "defer" | "close"; onClose: () => void }) {
  const { t } = useTranslation();
  const { held, refresh } = useFindingRefresh();
  const [text, setText] = useState("");
  const decide = useFindingCommand(finding, action);
  async function submit(event: FormEvent) {
    event.preventDefault();
    const body = action === "close" ? { reason: text } : { comment: text };
    if (!(await decide.run({ ...body, expected_version: finding.version }))) return;
    await refresh();
    onClose();
  }
  return (
    <Modal centered title={t(`findings.${action}_title`)} onClose={onClose}>
      <form className="stack" onSubmit={submit}>
        <p className="muted small">{t(`findings.${action}_hint`)}</p>
        <p className="finding-text">{finding.description}</p>
        <Field label={t(`findings.${action}_text`)}>
          <input autoFocus value={text} onChange={(e) => setText(e.target.value)} />
        </Field>
        <ErrorMessage error={decide.error} />
        <div className="actions">
          <button type="submit" disabled={decide.pending || held || (action === "close" && !text.trim())}>
            {t(`findings.${action}`)}
          </button>
        </div>
      </form>
    </Modal>
  );
}

const LIST_FIRST = 5;

/** What is not put right on all the vehicles: the list of faults of the company's own fleet, and
 * what the clients have put off. */
export function FindingsList({ q }: { q: string }) {
  const { t } = useTranslation();
  const company = useCompany();
  const can = useCan();
  const mayView = can("service.view") || can("vehicle.view");
  const [whose, setWhose] = useState<"own" | "client" | null>(null);
  const [all, setAll] = useState(false);
  const query = useApi<{ findings: ServiceFinding[] }>(["service-findings", company.public_id], `/c/${company.public_id}/service/findings`, mayView);
  const found = query.data?.findings ?? [];
  if (found.length === 0) return null;
  const own = found.filter((f) => f.vehicle_relation !== "client");
  const clients = found.filter((f) => f.vehicle_relation === "client");
  const side = whose ?? (own.length ? "own" : "client");
  const needle = q.trim().toLowerCase();
  const groups = byVehicle(
    (side === "own" ? own : clients).filter((f) => !needle || `${f.vehicle_name} ${f.description}`.toLowerCase().includes(needle)),
  );
  return (
    <Card title={t("findings.list_title")}>
      {own.length && clients.length ? (
        <FilterTabs
          label={t("findings.list_whose")}
          items={[
            ["own", t("findings.list_own", { n: own.length })],
            ["client", t("findings.list_client", { n: clients.length })],
          ]}
          value={side}
          onChange={setWhose}
        />
      ) : null}
      {groups.length === 0 ? <p className="muted small">{t("findings.list_nothing")}</p> : null}
      <ul className="due-list" data-testid="findings-list">
        {(all || needle ? groups : groups.slice(0, LIST_FIRST)).map((group) => {
          const [first] = group;
          if (!first) return null;
          return (
            <li key={first.vehicle_card_id}>
              <div>
                <Link to={companyPath(company, `/vehicles/${first.vehicle_card_id}?tab=service`)}>{first.vehicle_name}</Link>
                {group.map((f) => (
                  <div key={f.id} className="finding-line">
                    <span className={URGENCY_BADGE[f.urgency]}>{t(`findings.urgency_${f.urgency}`)}</span> {f.description}
                  </div>
                ))}
              </div>
              <div className="due-service">
                <Arrange findings={group} />
              </div>
            </li>
          );
        })}
      </ul>
      {!all && !needle && groups.length > LIST_FIRST ? (
        <button type="button" className="secondary small" onClick={() => setAll(true)}>
          {t("findings.list_all", { n: groups.length })}
        </button>
      ) : null}
    </Card>
  );
}

/** At the intake: what was noticed before and is not put right. */
export function IntakeFindings({ findings }: { findings: IntakeVehicle["findings"] }) {
  const { t } = useTranslation();
  if (findings.length === 0) return null;
  return (
    <div className="alert warn" data-testid="intake-findings">
      <strong>{t("findings.intake_title")}</strong>
      {findings.map((f) => (
        <div key={f.id} className="finding-line">
          <span className={URGENCY_BADGE[f.urgency]}>{t(`findings.urgency_${f.urgency}`)}</span> {f.description}
        </div>
      ))}
      <div className="small">{t("findings.intake_hint")}</div>
    </div>
  );
}
