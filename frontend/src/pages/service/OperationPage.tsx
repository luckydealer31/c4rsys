import { Fragment, useState, type FormEvent, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Link, useParams } from "react-router";

import { ApiError } from "../../api/client";
import { useApi } from "../../api/queries";
import type { Client, ServiceOperation } from "../../api/types";
import { useCommand } from "../../api/useCommand";
import { DocumentReader } from "../../components/DocumentReader";
import { MomentField } from "../../components/MomentField";
import { Card, ErrorMessage, Field, FilterTabs, IconButton, Loading, Modal } from "../../components/ui";
import { BackTitle } from "../../layout/BackTitle";
import { companyPath, useCan, useCompany } from "../../layout/CompanyShell";
import { formatMoment, fromLocalInput, toLocalInput } from "../../time";
import { clientName } from "../clients/ClientsPage";
import { ContactLink } from "../clients/ContactLink";
import { LinkedDocuments } from "../documents/DocumentsPage";
import { ServiceInspectionsCard } from "../inspections/Blocks";
import { OrderLeft, OrderOffer, useOrderOffer } from "../orders/CancelWith";
import { useLocations } from "../settings/LocationsPage";
import { TagsLine } from "../tags/Tags";
import { LinkedTasks } from "../tasks/TasksPage";
import { useVehicles } from "../vehicles/VehiclesPage";
import { daysIn, isOverdue } from "./board";
import { nextStep } from "./card";
import { undecidedNew } from "./findingRules";
import { OperationFindings } from "./Findings";
import { FitCard } from "./FitCard";
import {
  FINAL_STATES,
  HOLDING_STATES,
  useContractors,
  useMaintenanceRefresh,
  useOperationRefresh,
  type OperationAnswer as Result,
  useServiceOperation,
  useServicePosts,
  useServiceWorks,
  useWorkSets,
  zoneOf,
} from "./hooks";
import { Jobs, JobWindow, type JobMode } from "./OperationJobs";
import { worksOfSet } from "./sets";
import { WaitLines, WaitsWindow } from "./Waits";
import { AddSet, TakeParts, WorkOptions } from "./WorkSets";

/** The windows of the card besides those of its works. */
type Shown = "add_job" | "set_parts" | "plan" | "place" | "waits" | "hand_over" | "end" | "reopen" | { mode: JobMode; job: string };

/** A service operation: plan, acceptance, place, works and their results (§ 16.2–16.4). Its next
 * step and its main facts are in sight at once (customer's decision of 25.12.2026). The layout
 * follows the page of an order, which the customer has accepted: the contents at the left, the
 * facts at the right, every action in a window — PROPOSAL (agent). */
export function ServiceOperationPage() {
  const { t } = useTranslation();
  const { id } = useParams();
  const company = useCompany();
  const can = useCan();
  const locations = useLocations();
  const query = useServiceOperation(id);
  const [shown, setShown] = useState<Shown | null>(null);
  const op = query.data?.operation;
  if (query.isLoading) return <Loading />;
  if (!op) return <ErrorMessage error={query.error instanceof ApiError ? query.error : null} />;
  const location = locations.data?.locations.find((l) => l.id === op.location_id);
  const zone = zoneOf(location, company);
  const final = FINAL_STATES.includes(op.state);
  const started = op.state === "in_progress";
  const mayAdd = !final && can("service.create");
  const close = () => setShown(null);
  const chosen = typeof shown === "object" && shown ? op.jobs.find((job) => job.id === shown.job) : undefined;
  return (
    <div className="page order-page service-card">
      <BackTitle fallback={companyPath(company, "/service?tab=work")}>
        <h1>
          {t("service.operation_title", { number: op.number })}{" "}
          <span className={`badge ${final ? "" : "warn"}`}>{t(`service.state_${op.state}`)}</span>
          {op.waits.map((wait) => (
            <Fragment key={wait.kind}>
              {" "}
              <span className="badge warn">{t(`service.wait_${wait.kind}`)}</span>
            </Fragment>
          ))}
        </h1>
        <TagsLine kind="service_operation" id={op.id} />
        <div className="actions">
          {!final && can("service.handover") ? (
            <button type="button" className="secondary" onClick={() => setShown("hand_over")}>
              {t("service.to_contractor")}
            </button>
          ) : null}
          {!final && can("service.cancel") ? (
            <button type="button" className="secondary" onClick={() => setShown("end")}>
              {started ? t("service.terminate") : t("service.cancel")}
            </button>
          ) : null}
          {op.state === "works_done" && can("service.reopen") ? (
            <button type="button" className="secondary" onClick={() => setShown("reopen")}>
              {t("service.reopen")}
            </button>
          ) : null}
        </div>
      </BackTitle>

      <NextStepCard
        op={op}
        zone={zone}
        onAddJob={mayAdd ? () => setShown("add_job") : undefined}
        onJob={(mode, job) => setShown({ mode, job })}
      />

      <div className="order-grid">
        <div className="order-main">
          <Jobs
            op={op}
            zone={zone}
            onAdd={mayAdd ? () => setShown("add_job") : undefined}
            onOpen={(mode, job) => setShown({ mode, job: job.id })}
            onSetParts={() => setShown("set_parts")}
          />
          {/* The order of an outer service: its works, parts and mileage (§ 25.9.4, stage 4). */}
          {mayAdd ? <OrderReading op={op} /> : null}
          <OperationFindings op={op} />
          <FitCard op={op} />
          <Handovers op={op} zone={zone} />
          <Attached op={op} />
        </div>
        <aside className="order-aside" aria-label={t("service.about")} data-testid="service-facts">
          <Facts
            op={op}
            zone={zone}
            locationName={location?.name}
            onPlan={() => setShown("plan")}
            onPlace={() => setShown("place")}
            onWaits={() => setShown("waits")}
          />
        </aside>
      </div>

      {chosen && typeof shown === "object" && shown ? (
        <JobWindow key={`${shown.mode}-${chosen.id}`} mode={shown.mode} op={op} job={chosen} zone={zone} onClose={close} />
      ) : null}
      {shown === "add_job" ? <AddJob op={op} onClose={close} /> : null}
      {shown === "set_parts" ? <TakeParts op={op} onClose={close} /> : null}
      {shown === "plan" ? <Plan op={op} zone={zone} onClose={close} /> : null}
      {shown === "place" ? <Place op={op} onClose={close} /> : null}
      {shown === "waits" ? <WaitsWindow op={op} onClose={close} /> : null}
      {shown === "hand_over" ? <HandOver op={op} zone={zone} onClose={close} /> : null}
      {shown === "end" ? <End op={op} onClose={close} /> : null}
      {shown === "reopen" ? <Reopen op={op} onClose={close} /> : null}
    </div>
  );
}

function OrderReading({ op }: { op: ServiceOperation }) {
  const { t } = useTranslation();
  const refresh = useOperationRefresh();
  const refreshMaintenance = useMaintenanceRefresh();
  // Whose works they are must be known: the contractor is chosen by hand.
  if (!op.counterparty_id && !op.handovers.length && !op.jobs.some((job) => job.contractor_id)) return null;
  return (
    <Card title={t("document_reading.service_order_title")}>
      <p className="muted small">{t("document_reading.service_order_about")}</p>
      <DocumentReader
        target={{ type: "service_operation", id: op.id }}
        tasks={["service_order"]}
        onApplied={async () => {
          await refresh();
          await refreshMaintenance();
        }}
      />
    </Card>
  );
}

/** What to do now, with its button when the employee has the right to it; without the right —
 * what is waited for. */
function NextStepCard({
  op,
  zone,
  onAddJob,
  onJob,
}: {
  op: ServiceOperation;
  zone: string;
  onAddJob?: () => void;
  onJob: (mode: JobMode, job: string) => void;
}) {
  const { t } = useTranslation();
  const company = useCompany();
  const can = useCan();
  const step = nextStep(op);
  const blockers = op.blockers ?? [];
  if (!step && blockers.length === 0) return null;
  const toOrder = can("order.view") ? (
    <Link className="button" to={companyPath(company, `/orders/${op.order_id}`)}>
      {t("service.open_order")}
    </Link>
  ) : null;
  let action: ReactNode = null;
  if (step?.kind === "accept" && can("service.accept")) action = <Accept op={op} zone={zone} />;
  if (step?.kind === "add_job" && onAddJob) {
    action = (
      <button type="button" onClick={onAddJob}>
        {t("service.add_job")}
      </button>
    );
  }
  if ((step?.kind === "start" || step?.kind === "complete") && can("service.work")) {
    const { kind, job } = step;
    action = (
      <button type="button" onClick={() => onJob(kind, job.id)}>
        {t(`service.${kind}`)}
      </button>
    );
  }
  if (step?.kind === "awaiting_client" || step?.kind === "settle") action = toOrder;
  if (step?.kind === "finish" && can("service.complete")) action = <Finish op={op} />;
  const said = step?.kind === "settle" && op.is_internal ? "settle_internal" : step?.kind;
  return (
    <section className="card next-step" data-testid="next-step" data-step={step?.kind ?? "none"}>
      {step ? (
        <div className="next-step-line">
          <div className="next-step-text">
            <h2 className="muted small">{t("service.next_title")}</h2>
            <strong>{t(`service.next_${said}`, "job" in step ? { work: step.job.name } : {})}</strong>
            {"job" in step && step.job.executor_name ? (
              <div className="muted small">
                {t("service.executor")}: {step.job.executor_name}
              </div>
            ) : null}
          </div>
          {action}
        </div>
      ) : null}
      {/* They are kept with the vehicle, so they do not forbid the finish — PROPOSAL (agent). */}
      {step?.kind === "finish" && undecidedNew(op) ? (
        <p className="alert warn">{t("findings.before_finish", { n: undecidedNew(op) })}</p>
      ) : null}
      {blockers.map((b) => (
        <p key={b} className="alert warn">
          {t(`service.blocker_${b}`)}
        </p>
      ))}
    </section>
  );
}

/** Whose the vehicle is, where it stands and until when. */
function Facts({
  op,
  zone,
  locationName,
  onPlan,
  onPlace,
  onWaits,
}: {
  op: ServiceOperation;
  zone: string;
  locationName?: string;
  onPlan: () => void;
  onPlace: () => void;
  onWaits: () => void;
}) {
  const { t, i18n } = useTranslation();
  const company = useCompany();
  const can = useCan();
  const vehicles = useVehicles(can("vehicle.view"));
  const client = useApi<{ client: Client }>(
    ["client", company.public_id, op.client_id ?? ""],
    `/c/${company.public_id}/clients/${op.client_id ?? ""}`,
    Boolean(op.client_id) && (can("client.find") || can("client.list")),
  );
  const now = new Date();
  const final = FINAL_STATES.includes(op.state);
  const when = (value: string | null) => formatMoment(value, zone, i18n.language);
  const plate = vehicles.data?.vehicles.find((v) => v.id === op.vehicle_card_id)?.characteristics.plate ?? "";
  const person = client.data?.client;
  const phones = (person?.contacts ?? []).filter((c) => c.kind === "phone");
  const days = daysIn(op, now);
  const mayPlan = (op.state === "planned" || op.state === "accepted") && can("service.create");
  const mayWait = !final && can("service.create");
  const mayPlace = Boolean(op.location_id && op.accepted_at) && HOLDING_STATES.includes(op.state) && can("service.place");
  return (
    <Card>
      <dl className="facts">
        <dt>{t("service.vehicle")}</dt>
        <dd>
          <Link to={companyPath(company, `/vehicles/${op.vehicle_card_id}`)}>{op.vehicle_name ?? "—"}</Link>
          {/* The name of a vehicle may be made with its plate (§ 8.1.10): it is not written twice. */}
          {plate && !op.vehicle_name?.includes(plate) ? ` · ${plate}` : ""}
        </dd>
        <dt>{t("orders.client")}</dt>
        <dd>
          {op.is_internal ? (
            t("orders.internal_order")
          ) : person ? (
            <Link to={companyPath(company, `/clients/${person.id}`)}>{clientName(person)}</Link>
          ) : (
            "—"
          )}
          {phones.map((contact) => (
            <div key={contact.value}>
              <ContactLink contact={contact} />
            </div>
          ))}
        </dd>
        {op.location_id ? (
          <>
            <dt>{t("service.place")}</dt>
            <dd>
              <span className="fact-edit">
                <span>
                  {/* A finished service has left the general zone (§ 16.1.4). */}
                  {[op.post_name ?? (final ? "" : t("service.general_zone")), locationName].filter(Boolean).join(" · ") || "—"}
                </span>
                {mayPlace ? <IconButton icon="edit" label={t("service.change_place")} onClick={onPlace} /> : null}
              </span>
              {/* § 16.3.5: after the last work the post is free, though the vehicle is still here. */}
              {op.post_name && op.post_released_at && !final ? <div className="muted small">{t("service.post_released")}</div> : null}
            </dd>
          </>
        ) : null}
        {op.counterparty_name ? (
          <>
            <dt>{t("service.contractor")}</dt>
            <dd>{op.counterparty_name}</dd>
          </>
        ) : null}
        {op.waits.length || mayWait ? (
          <>
            <dt>{t("service.waits")}</dt>
            <dd className="fact-waits">
              <span className="wait-lines">
                {op.waits.length ? <WaitLines waits={op.waits} sinceOf={(since) => t("service.wait_since", { at: when(since) })} /> : t("service.waits_nothing")}
              </span>
              {mayWait ? <IconButton icon="edit" label={t("service.waits_change")} onClick={onWaits} /> : null}
            </dd>
          </>
        ) : null}
        <dt>{t("service.plan")}</dt>
        <dd>
          <span className="fact-edit">
            <span>
              {op.planned_start ? (
                <>
                  {when(op.planned_start)}
                  {op.planned_end ? (
                    <>
                      {" —"}
                      <br />
                      {when(op.planned_end)}
                    </>
                  ) : null}
                </>
              ) : (
                t("service.no_plan")
              )}
            </span>
            {mayPlan ? <IconButton icon="edit" label={t("service.change_plan")} onClick={onPlan} /> : null}
            {!final && isOverdue(op, now) ? (
              <span className="badge danger">{t("service.board_overdue")}</span>
            ) : null}
          </span>
        </dd>
        {op.accepted_at ? (
          <>
            <dt>{t("service.accepted_at")}</dt>
            <dd>
              {when(op.accepted_at)}
              {days > 0 ? <div className="muted small">{t("service.board_days", { days })}</div> : null}
            </dd>
          </>
        ) : null}
        {op.finished_at ? (
          <>
            <dt>{t("service.finished_at")}</dt>
            <dd>{when(op.finished_at)}</dd>
          </>
        ) : null}
        {op.end_reason ? (
          <>
            <dt>{t("service.end_reason")}</dt>
            <dd>{op.end_reason}</dd>
          </>
        ) : null}
        <dt>{t("service.order")}</dt>
        <dd>
          {/* A mechanic does not see the orders: a link would lead nowhere. */}
          {can("order.view") ? (
            <Link to={companyPath(company, `/orders/${op.order_id}`)}>{t("service.order_number", { number: op.order_number })}</Link>
          ) : (
            t("service.order_number", { number: op.order_number })
          )}
        </dd>
      </dl>
    </Card>
  );
}

const TASK_RIGHTS = ["tasks.own", "tasks.queue", "tasks.create", "tasks.view_all", "tasks.manage"];

/** The inspections, the documents and the tasks share one block with tabs, as in an order. */
function Attached({ op }: { op: ServiceOperation }) {
  const { t } = useTranslation();
  const can = useCan();
  const [tab, setTab] = useState<"inspections" | "documents" | "tasks">("inspections");
  const tabs: [typeof tab, string][] = [["inspections", t("inspections.title")]];
  if (can("documents.view") || can("documents.upload")) tabs.push(["documents", t("nav.documents")]);
  if (TASK_RIGHTS.some(can)) tabs.push(["tasks", t("nav.tasks")]);
  return (
    <section className="card order-tabs" data-testid="service-tabs">
      <FilterTabs label={t("service.attached")} items={tabs} value={tab} onChange={setTab} />
      {tab === "inspections" ? <ServiceInspectionsCard op={op} /> : null}
      {tab === "documents" ? <LinkedDocuments objectType="service_operation" objectId={op.id} /> : null}
      {tab === "tasks" ? <LinkedTasks objectType="service_operation" objectId={op.id} /> : null}
    </section>
  );
}

function usePosts(op: ServiceOperation) {
  const posts = useServicePosts();
  return (posts.data?.posts ?? []).filter((p) => p.location_id === op.location_id && p.state === "active");
}

function opCommand(cmp: string, op: ServiceOperation, action: string) {
  return `/c/${cmp}/service/operations/${op.id}/${action}`;
}

function Accept({ op, zone }: { op: ServiceOperation; zone: string }) {
  const { t } = useTranslation();
  const company = useCompany();
  const refresh = useOperationRefresh();
  const posts = usePosts(op);
  // The card may stay open for long: until the time is changed by hand, it is the present one.
  const [entered, setAt] = useState<string | null>(null);
  const at = entered ?? toLocalInput(new Date(), zone);
  // The post of the plan, until another is chosen here: the plan may be changed meanwhile.
  const [chosen, setPostId] = useState<string | null>(null);
  const postId = chosen ?? op.post_id ?? "";
  const accept = useCommand<Record<string, unknown>, Result>(opCommand(company.public_id, op, "accept"));
  async function submit(event: FormEvent) {
    event.preventDefault();
    const moment = entered ?? toLocalInput(new Date(), zone);
    const result = await accept.run({ accepted_at: fromLocalInput(moment, zone), post_id: postId || null, expected_version: op.version });
    if (result) await refresh(result);
  }
  return (
    <div className="next-step-form">
      <form className="row" onSubmit={submit}>
        <Field label={t("service.accepted_at")}>
          <MomentField value={at} onChange={setAt} />
        </Field>
        <PostSelect posts={posts} value={postId} onChange={setPostId} />
        <div className="actions">
          <button type="submit" disabled={accept.pending}>
            {t("service.accept")}
          </button>
        </div>
      </form>
      <ErrorMessage error={accept.error} />
    </div>
  );
}

export function PostSelect({
  posts,
  value,
  onChange,
}: {
  posts: { id: string; name: string }[];
  value: string;
  onChange: (value: string) => void;
}) {
  const { t } = useTranslation();
  return (
    <Field label={t("service.post")}>
      <select value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">{t("service.general_zone")}</option>
        {posts.map((p) => (
          <option key={p.id} value={p.id}>
            {p.name}
          </option>
        ))}
      </select>
    </Field>
  );
}

/** Until the service starts its planned time and post change (§ 16.2.6). */
function Plan({ op, zone, onClose }: { op: ServiceOperation; zone: string; onClose: () => void }) {
  const { t } = useTranslation();
  const company = useCompany();
  const refresh = useOperationRefresh();
  const posts = usePosts(op);
  const [start, setStart] = useState(op.planned_start ? toLocalInput(new Date(op.planned_start), zone) : "");
  const [end, setEnd] = useState(op.planned_end ? toLocalInput(new Date(op.planned_end), zone) : "");
  const [postId, setPostId] = useState(op.post_id ?? "");
  const plan = useCommand<Record<string, unknown>, Result>(opCommand(company.public_id, op, "plan"));
  async function submit(event: FormEvent) {
    event.preventDefault();
    const result = await plan.run({
      planned_start: start ? fromLocalInput(start, zone) : null,
      planned_end: end ? fromLocalInput(end, zone) : null,
      post_id: postId || null,
      expected_version: op.version,
    });
    if (!result) return;
    onClose();
    await refresh(result);
  }
  return (
    <Modal roomy title={t("service.plan_title")} onClose={onClose}>
      <form className="row" onSubmit={submit}>
        <Field label={t("service.planned_start")}>
          <MomentField value={start} onChange={setStart} />
        </Field>
        <Field label={t("service.planned_end")}>
          <MomentField value={end} onChange={setEnd} />
        </Field>
        <PostSelect posts={posts} value={postId} onChange={setPostId} />
        <div className="actions">
          <button type="submit" disabled={plan.pending}>
            {t("common.save")}
          </button>
        </div>
      </form>
      <ErrorMessage error={plan.error} />
    </Modal>
  );
}

/** Between a post and the general zone; leaving the post frees it (§ 16.3.4–16.3.5). */
function Place({ op, onClose }: { op: ServiceOperation; onClose: () => void }) {
  const { t } = useTranslation();
  const company = useCompany();
  const refresh = useOperationRefresh();
  const posts = usePosts(op);
  const [postId, setPostId] = useState(op.post_id ?? "");
  const place = useCommand<Record<string, unknown>, Result>(opCommand(company.public_id, op, "place"));
  async function submit(event: FormEvent) {
    event.preventDefault();
    const result = await place.run({ post_id: postId || null, expected_version: op.version });
    if (!result) return;
    onClose();
    await refresh(result);
  }
  return (
    <Modal centered title={t("service.place_title")} onClose={onClose}>
      <form onSubmit={submit}>
        <PostSelect posts={posts} value={postId} onChange={setPostId} />
        <div className="actions">
          <button type="submit" disabled={place.pending}>
            {t("service.move")}
          </button>
        </div>
      </form>
      <ErrorMessage error={place.error} />
    </Modal>
  );
}

function Finish({ op }: { op: ServiceOperation }) {
  const { t } = useTranslation();
  const company = useCompany();
  const refresh = useOperationRefresh();
  const finish = useCommand<Record<string, unknown>, Result>(opCommand(company.public_id, op, "finish"));
  return (
    <>
      <button
        type="button"
        disabled={finish.pending}
        onClick={() => void finish.run({ expected_version: op.version }).then((r) => (r ? refresh(r) : undefined))}
      >
        {t("service.finish")}
      </button>
      <ErrorMessage error={finish.error} />
    </>
  );
}

/** A service finished by mistake is opened again by a separate right (§ 16.8.2): works may be
 * added or corrected and it is finished again; the done works keep their results. */
function Reopen({ op, onClose }: { op: ServiceOperation; onClose: () => void }) {
  const { t } = useTranslation();
  const company = useCompany();
  const refresh = useOperationRefresh();
  const [reason, setReason] = useState("");
  const reopen = useCommand<Record<string, unknown>, Result>(opCommand(company.public_id, op, "reopen"));
  async function submit(event: FormEvent) {
    event.preventDefault();
    const result = await reopen.run({ reason, expected_version: op.version });
    if (!result) return;
    onClose();
    await refresh(result);
  }
  return (
    <Modal centered title={t("service.reopen_title")} onClose={onClose}>
      <p className="muted small">{t("service.reopen_hint")}</p>
      <form onSubmit={submit}>
        <Field label={t("service.reopen_reason")}>
          <input value={reason} onChange={(e) => setReason(e.target.value)} />
        </Field>
        <div className="actions">
          <button type="submit" disabled={reopen.pending || !reason.trim()}>
            {t("service.reopen")}
          </button>
        </div>
      </form>
      <ErrorMessage error={reopen.error} />
    </Modal>
  );
}

/** «Cancel» before any start, «Terminate» after one (§ 16.4.8). */
function End({ op, onClose }: { op: ServiceOperation; onClose: () => void }) {
  const { t } = useTranslation();
  const company = useCompany();
  const refresh = useOperationRefresh();
  const [reason, setReason] = useState("");
  const started = op.state === "in_progress";
  const end = useCommand<Record<string, unknown>, Result>(opCommand(company.public_id, op, started ? "terminate" : "cancel"));
  // The only position of its order: the order is offered to be cancelled with it (decision of
  // 16–17.11.2026). A started operation is terminated, not cancelled: what was done stays.
  const offer = useOrderOffer(started ? null : op.order_id, [op.id]);
  // Ended, and its order could not be cancelled: this is said before the window is closed.
  const [orderLeft, setOrderLeft] = useState<Result | null>(null);
  async function done(result: Result) {
    onClose();
    await refresh(result);
  }
  async function submit(event: FormEvent) {
    event.preventDefault();
    const result = await end.run({ reason, expected_version: op.version });
    if (!result) return;
    if (offer.wanted && !(await offer.cancel(reason))) {
      setOrderLeft(result);
      return;
    }
    await done(result);
  }
  if (orderLeft) {
    return (
      <Modal centered title={t("service.cancel_title")} onClose={() => void done(orderLeft)}>
        <OrderLeft offer={offer} onClose={() => void done(orderLeft)} />
      </Modal>
    );
  }
  return (
    <Modal centered title={started ? t("service.terminate_title") : t("service.cancel_title")} onClose={onClose}>
      <p className="muted small">{started ? t("service.terminate_hint") : t("service.cancel_hint")}</p>
      <form onSubmit={submit}>
        <Field label={t("service.end_reason")}>
          <input value={reason} onChange={(e) => setReason(e.target.value)} />
        </Field>
        <OrderOffer offer={offer} />
        <div className="actions">
          <button type="submit" className="danger" disabled={end.pending || offer.pending || !reason.trim()}>
            {started ? t("service.terminate") : t("service.cancel")}
          </button>
        </div>
      </form>
      <ErrorMessage error={end.error} />
    </Modal>
  );
}

/** Several works are added one after another: the window stays until it is closed. A set brings
 * all its works and their parts at once (customer's decision of 25.12.2026). */
function AddJob({ op, onClose }: { op: ServiceOperation; onClose: () => void }) {
  const { t } = useTranslation();
  const company = useCompany();
  const refresh = useOperationRefresh();
  const can = useCan();
  const works = useServiceWorks();
  const query = useWorkSets();
  const contractors = useContractors(can("service.external"));
  // A work, or `set:` and a set.
  const [picked, setPicked] = useState("");
  const [contractorId, setContractorId] = useState("");
  const [added, setAdded] = useState<string[]>([]);
  const add = useCommand<Record<string, unknown>, Result>(opCommand(company.public_id, op, "jobs"));
  const active = (works.data?.works ?? []).filter((w) => w.state === "active");
  const sets = (query.data?.sets ?? []).filter((s) => s.state === "active" && worksOfSet(s).length > 0);
  const set = sets.find((s) => `set:${s.id}` === picked);
  function told(names: string[]) {
    setAdded((before) => [...before, ...names]);
    setPicked("");
  }
  async function submit(event: FormEvent) {
    event.preventDefault();
    const result = await add.run({ work_id: picked, contractor_id: contractorId || null, expected_version: op.version });
    if (result) {
      told([active.find((w) => w.id === picked)?.name ?? ""]);
      await refresh(result);
    }
  }
  const choice = (
    <Field label={t(sets.length ? "service.work_or_set" : "service.work")}>
      <select value={picked} onChange={(e) => setPicked(e.target.value)}>
        <option value="">—</option>
        {sets.length ? (
          <optgroup label={t("service.sets")}>
            {sets.map((s) => (
              <option key={s.id} value={`set:${s.id}`}>
                {s.name}
              </option>
            ))}
          </optgroup>
        ) : null}
        <WorkOptions works={active} />
      </select>
    </Field>
  );
  return (
    <Modal roomy title={t("service.add_job")} onClose={onClose}>
      {works.data && active.length === 0 ? <p className="muted">{t("service.no_works")}</p> : null}
      {set ? (
        <>
          <div className="row">{choice}</div>
          <AddSet key={set.id} op={op} set={set} onAdded={told} />
        </>
      ) : (
        <form className="row" onSubmit={submit}>
          {choice}
          {can("service.external") && op.location_id ? (
            <Field label={t("service.performer")}>
              <select value={contractorId} onChange={(e) => setContractorId(e.target.value)}>
                <option value="">{t("service.own_staff")}</option>
                {(contractors.data?.counterparties ?? []).map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </Field>
          ) : null}
          <div className="actions">
            <button type="submit" disabled={add.pending || !picked}>
              {t("service.add")}
            </button>
          </div>
        </form>
      )}
      <ErrorMessage error={add.error} />
      {added.length ? (
        <p className="alert ok" role="status">
          {t("service.jobs_added", { works: added.join(", ") })}
        </p>
      ) : null}
    </Modal>
  );
}

/** The vehicle or a part handed over to a contractor and returned, apart from the results of
 * the works (§ 16.6.6). */
function Handovers({ op, zone }: { op: ServiceOperation; zone: string }) {
  const { t, i18n } = useTranslation();
  const can = useCan();
  if (op.handovers.length === 0) return null;
  return (
    <Card title={t("service.handovers")}>
      {op.handovers.map((h) => (
        <div key={h.id} className="small">
          {h.kind === "vehicle" ? t("service.handover_vehicle") : h.description} → {h.counterparty_name ?? "—"} ·{" "}
          {formatMoment(h.handed_at, zone, i18n.language)}
          {h.returned_at
            ? ` · ${t("service.returned_at", { at: formatMoment(h.returned_at, zone, i18n.language) })}`
            : null}
          {!h.returned_at && can("service.handover") ? <ReturnHandover handoverId={h.id} version={h.version} zone={zone} /> : null}
        </div>
      ))}
    </Card>
  );
}

function HandOver({ op, zone, onClose }: { op: ServiceOperation; zone: string; onClose: () => void }) {
  const { t } = useTranslation();
  const company = useCompany();
  const refresh = useOperationRefresh();
  const contractors = useContractors();
  const [kind, setKind] = useState<"vehicle" | "part">("vehicle");
  const [description, setDescription] = useState("");
  const [contractorId, setContractorId] = useState(op.counterparty_id ?? "");
  const [at, setAt] = useState(toLocalInput(new Date(), zone));
  const hand = useCommand<Record<string, unknown>, Result>(opCommand(company.public_id, op, "handovers"));
  async function submit(event: FormEvent) {
    event.preventDefault();
    const result = await hand.run({
      kind,
      description,
      counterparty_id: contractorId || null,
      handed_at: fromLocalInput(at, zone),
      expected_version: op.version,
    });
    if (!result) return;
    onClose();
    await refresh(result);
  }
  return (
    <Modal roomy title={t("service.to_contractor")} onClose={onClose}>
      <form className="row" onSubmit={submit}>
        <Field label={t("service.handover_what")}>
          <select value={kind} onChange={(e) => setKind(e.target.value as "vehicle" | "part")}>
            <option value="vehicle">{t("service.handover_vehicle")}</option>
            <option value="part">{t("service.handover_part")}</option>
          </select>
        </Field>
        {kind === "part" ? (
          <Field label={t("service.part_description")}>
            <input value={description} onChange={(e) => setDescription(e.target.value)} />
          </Field>
        ) : null}
        <Field label={t("service.contractor")}>
          <select value={contractorId} onChange={(e) => setContractorId(e.target.value)}>
            <option value="">—</option>
            {(contractors.data?.counterparties ?? []).map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label={t("service.handed_at")}>
          <MomentField value={at} onChange={setAt} />
        </Field>
        <div className="actions">
          <button type="submit" disabled={hand.pending || !contractorId || (kind === "part" && !description.trim())}>
            {t("service.hand_over")}
          </button>
        </div>
        <ErrorMessage error={hand.error} />
      </form>
    </Modal>
  );
}

function ReturnHandover({ handoverId, version, zone }: { handoverId: string; version: number; zone: string }) {
  const { t } = useTranslation();
  const company = useCompany();
  const refresh = useOperationRefresh();
  const [at, setAt] = useState(toLocalInput(new Date(), zone));
  const back = useCommand<Record<string, unknown>, Result>(`/c/${company.public_id}/service/handovers/${handoverId}/return`);
  return (
    <form
      className="row"
      onSubmit={(event) => {
        event.preventDefault();
        void back.run({ returned_at: fromLocalInput(at, zone), expected_version: version }).then((r) => (r ? refresh(r) : undefined));
      }}
    >
      <Field label={t("service.returned")}>
        <MomentField value={at} onChange={setAt} />
      </Field>
      <div className="actions">
        <button type="submit" className="secondary small" disabled={back.pending}>
          {t("service.mark_returned")}
        </button>
      </div>
      <ErrorMessage error={back.error} />
    </form>
  );
}
