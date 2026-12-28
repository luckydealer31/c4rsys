import { useCallback, useRef, useState, type FormEvent, type ReactNode } from "react";
import { useTranslation } from "react-i18next";

import { useApi } from "../../api/queries";
import type { ServiceJob, ServiceMaterial, ServiceOperation } from "../../api/types";
import { useCommand } from "../../api/useCommand";
import { MomentField } from "../../components/MomentField";
import { MotionIcon } from "../../components/motion/MotionIcon";
import { ErrorMessage, Field, Info, Modal } from "../../components/ui";
import { useDismiss } from "../../components/useDismiss";
import { useCan, useCompany } from "../../layout/CompanyShell";
import { formatMoment, fromLocalInput, toLocalInput } from "../../time";
import { FixedDamagesPicker, type FixedChoice } from "../inspections/Blocks";
import { PhotoInput } from "../inspections/Media";
import { StockAdder } from "../warehouse/Sales";
import { progressOf, worksSum } from "./board";
import { notBefore } from "./card";
import { CLIENT_DECLINED } from "./findingRules";
import {
  FINAL_STATES,
  HOLDING_STATES,
  price,
  useExecutors,
  useHeld,
  useOperationRefresh,
  type OperationAnswer as Result,
} from "./hooks";
import { MaterialExtras, OwnMaterials, RemovePart, ReplacesPicker, useWarehouseChoices } from "./Parts";
import { WorkPhotos } from "./WorkPhotos";
import { SetPartsNote } from "./WorkSets";

/** What is done with a work in a window of its own. */
export type JobMode =
  | "start"
  | "complete"
  | "terminate"
  | "cancel"
  | "price"
  | "assign"
  | "contractor-cost"
  | "correct"
  | "open"
  | "material";

const LABELS: Record<JobMode, string> = {
  start: "service.start",
  complete: "service.complete",
  terminate: "service.terminate_job",
  cancel: "service.cancel_job",
  price: "service.change_price",
  assign: "service.assign",
  "contractor-cost": "service.contractor_cost",
  correct: "service.correct_job",
  open: "service.open_job",
  material: "service.add_material",
};

/** The works of the operation, the main thing of its card (customer's decision of 25.12.2026).
 * A work shows the one action that comes next; the others are in its menu. */
export function Jobs({
  op,
  zone,
  onAdd,
  onOpen,
  onSetParts,
}: {
  op: ServiceOperation;
  zone: string;
  /** Without the right to add a work, or in a finished service, there is no button. */
  onAdd?: () => void;
  onOpen: (mode: JobMode, job: ServiceJob) => void;
  onSetParts: () => void;
}) {
  const { t, i18n } = useTranslation();
  const when = (value: string | null) => formatMoment(value, zone, i18n.language);
  const { done, total } = progressOf(op);
  const sum = worksSum(op);
  return (
    <section className="card" data-testid="service-works">
      <p className="service-reason">
        <span className="muted small">{t("service.reason")}</span>
        <span>{op.reason}</span>
      </p>
      <div className="order-contents-head">
        <h2>{t("service.works")}</h2>
        {onAdd ? (
          <div className="actions">
            <button type="button" className="secondary small" onClick={onAdd}>
              + {t("service.add_job")}
            </button>
          </div>
        ) : null}
      </div>
      {total ? (
        <p className="muted small">
          {t("service.board_progress", { done, total })}
          {sum
            ? ` · ${t(sum.complete ? "service.board_sum" : "service.board_sum_partial", {
                sum: sum.amount.toLocaleString(i18n.language, { minimumFractionDigits: Number.isInteger(sum.amount) ? 0 : 2 }),
                currency: sum.currency,
              })}`
            : ""}
        </p>
      ) : null}
      <SetPartsNote op={op} onTake={onSetParts} />
      {op.jobs.length === 0 ? <p className="muted">{t("service.no_jobs")}</p> : null}
      {op.jobs.map((job) => (
        <div key={job.id} className="job-row" data-testid="service-job" data-state={job.state}>
          <div className="job-head">
            <div className="job-what">
              <strong>{job.name}</strong>{" "}
              <span className={`badge ${job.state === "done" ? "ok" : job.state === "in_progress" ? "warn" : ""}`}>
                {t(`service.job_${job.state}`)}
              </span>
              {job.awaiting_client ? <span className="badge warn">{t("service.board_awaiting_client")}</span> : null}
              {job.editing_since ? <span className="badge warn">{t("service.job_editing")}</span> : null}
              <div className="small">
                {[
                  op.prices_shown ? price(job.price, job.currency, t) : "",
                  job.pricing === "hours" && job.hours ? t("service.terms_hours", { hours: Number(job.hours) }) : "",
                  job.contractor_id
                    ? `${t("service.contractor")}: ${job.contractor_name ?? "—"}`
                    : (job.executor_name ?? t("service.no_executor")),
                  job.set_name ? t("service.of_set", { name: job.set_name }) : "",
                  job.contractor_cost !== null
                    ? t("service.contractor_cost_value", { cost: Number(job.contractor_cost), currency: job.currency })
                    : "",
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </div>
              {job.actual_start ? (
                <div className="muted small">
                  {when(job.actual_start)}
                  {job.actual_end ? ` — ${when(job.actual_end)}` : ""}
                  {job.odometer ? ` · ${t("service.odometer_value", { value: Number(job.odometer) })}` : ""}
                </div>
              ) : null}
              {job.comment ? <div className="small">{job.comment}</div> : null}
              <WorkPhotos photos={job.photos} />
              {job.end_reason ? (
                <div className="muted small">{job.end_reason === CLIENT_DECLINED ? t("service.client_declined") : job.end_reason}</div>
              ) : null}
            </div>
            <JobActions op={op} job={job} onOpen={(mode) => onOpen(mode, job)} />
          </div>
          <Materials op={op} job={job} zone={zone} />
          <JobGoods op={op} job={job} />
          <OwnMaterials op={op} job={job} />
        </div>
      ))}
      <FreeGoods op={op} />
    </section>
  );
}

/** Customer's decision of 22.11.2026: the goods of the order are linked to a work and unlinked
 * again — they stay in the order with their price. */
function useGoodsLink() {
  const company = useCompany();
  const can = useCan();
  const refresh = useOperationRefresh();
  const link = useCommand<{ job_id: string; line_id: string; expected_version: number }, Result>(
    (b) => `/c/${company.public_id}/service/jobs/${b.job_id}/goods`,
  );
  const unlink = useCommand<{ line_id: string }, Result>((b) => `/c/${company.public_id}/service/goods/${b.line_id}/unlink`);
  const takeOff = useCommand<{ line_id: string }, Result>((b) => `/c/${company.public_id}/service/goods/${b.line_id}/take-off`);
  const done = async (result: Result | null) => {
    if (result) await refresh(result);
  };
  return { link, unlink, takeOff, done, may: can("service.create") || can("service.work") };
}

function goodsText(g: ServiceOperation["goods"][number]) {
  return [g.name, g.what, String(Number(g.quantity)), g.amount === null ? "" : `${g.amount} ${g.currency}`].filter(Boolean).join(" · ");
}

/** The goods of the order linked to this work. */
function JobGoods({ op, job }: { op: ServiceOperation; job: ServiceJob }) {
  const { t } = useTranslation();
  const { unlink, takeOff, done, may } = useGoodsLink();
  const items = op.goods.filter((g) => g.job_id === job.id);
  if (items.length === 0) return null;
  return (
    <div className="small job-goods" style={{ marginTop: 8 }}>
      {items.map((g) => (
        <div key={g.id}>
          {t("goods.of_order")}: {goodsText(g)}{" "}
          {may && g.state === "reserved" ? (
            <button type="button" className="link" disabled={unlink.pending} onClick={async () => done(await unlink.run({ line_id: g.id }))}>
              {t("goods.unlink")}
            </button>
          ) : null}
          {g.taken_off_at ? <span className="muted">{t("goods.taken_off")}</span> : null}
          {may && g.state === "sold" && g.installed && !g.taken_off_at && op.order_state === "open" ? (
            <>
              <button type="button" className="link" disabled={takeOff.pending} onClick={async () => done(await takeOff.run({ line_id: g.id }))}>
                {t("goods.take_off")}
              </button>{" "}
              <Info text={t("goods.take_off_hint")} />
            </>
          ) : null}
        </div>
      ))}
      <ErrorMessage error={unlink.error ?? takeOff.error} />
    </div>
  );
}

/** The goods of the order not linked to any work: a work is chosen for each. */
function FreeGoods({ op }: { op: ServiceOperation }) {
  const { t } = useTranslation();
  const { link, done, may } = useGoodsLink();
  const [chosen, setChosen] = useState<Record<string, string>>({});
  const items = op.goods.filter((g) => g.job_id === null && g.state === "reserved");
  const jobs = op.jobs.filter((j) => j.state === "planned" || j.state === "in_progress");
  if (items.length === 0) return null;
  return (
    <div className="free-goods">
      <h3>
        {t("goods.free")} <Info text={t("goods.free_hint")} />
      </h3>
      {items.map((g) => {
        const job = jobs.find((j) => j.id === chosen[g.id]);
        return (
          <div key={g.id} className="free-goods-row small">
            <span>{goodsText(g)}</span>
            {may && jobs.length ? (
              <>
                <select aria-label={t("goods.work")} value={chosen[g.id] ?? ""} onChange={(e) => setChosen({ ...chosen, [g.id]: e.target.value })}>
                  <option value="">{t("goods.work")}</option>
                  {jobs.map((j) => (
                    <option key={j.id} value={j.id}>
                      {j.name}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  className="secondary small"
                  disabled={!job || link.pending}
                  onClick={async () => job && done(await link.run({ job_id: job.id, line_id: g.id, expected_version: job.version }))}
                >
                  {t("goods.link")}
                </button>
              </>
            ) : null}
          </div>
        );
      })}
      <ErrorMessage error={link.error} />
    </div>
  );
}

type Action = { key: string; label: string; run: () => void; disabled?: boolean };

/** The action a work waits for is a button, a part is added beside it; what is done with a work
 * now and then is in the menu. The one filled button of the card is that of the next step. */
function JobActions({ op, job, onOpen }: { op: ServiceOperation; job: ServiceJob; onOpen: (mode: JobMode) => void }) {
  const { t } = useTranslation();
  const can = useCan();
  const company = useCompany();
  const refresh = useOperationRefresh();
  const take = useCommand<Record<string, unknown>, Result>(`/c/${company.public_id}/service/jobs/${job.id}/take`);
  const close = useCommand<Record<string, unknown>, Result>(`/c/${company.public_id}/service/jobs/${job.id}/close`);
  const holding = HOLDING_STATES.includes(op.state);
  const orderOpen = op.order_state !== "closed" && op.order_state !== "cancelled";
  const own = job.contractor_id === null;
  const waiting = job.state === "planned" || job.state === "in_progress";
  const editing = (job.state === "done" || job.state === "terminated") && Boolean(job.editing_since);
  const now = (command: typeof take) => () =>
    void command.run({ expected_version: job.version }).then((r) => (r ? refresh(r) : undefined));
  const opens = (mode: JobMode): Action => ({ key: mode, label: t(LABELS[mode]), run: () => onOpen(mode) });
  const taking: Action = { key: "take", label: t("service.take"), run: now(take), disabled: take.pending };

  const mayStart =
    job.state === "planned" && (holding || !own) && !FINAL_STATES.includes(op.state) && !job.awaiting_client && can("service.work");
  const mayTake = own && job.state === "planned" && !job.executor_id && can("service.work");
  const mayPart =
    waiting && !FINAL_STATES.includes(op.state) && can("service.create") && (can("warehouse.issue") || can("warehouse.reserve"));

  const main: Action[] = [];
  if (mayStart) main.push(opens("start"));
  else if (mayTake) main.push(taking);
  if (job.state === "in_progress" && can("service.work")) main.push(opens("complete"));
  // § 16.8.2: a finished work is opened for editing by a separate right, corrected, closed.
  if (editing && can("service.reopen")) {
    if (orderOpen) main.push(opens("correct"));
    main.push({ key: "close", label: t("service.close_job"), run: now(close), disabled: close.pending });
  }

  const others: Action[] = [];
  if (mayStart && mayTake) others.push(taking);
  if (own && waiting && can("service.assign")) others.push(opens("assign"));
  if (job.state !== "cancelled" && orderOpen && can("service.price")) others.push(opens("price"));
  if (!own && job.state !== "cancelled" && orderOpen && op.prices_shown && can("service.external")) others.push(opens("contractor-cost"));
  if (!waiting && job.state !== "cancelled" && !editing && orderOpen && can("service.reopen")) others.push(opens("open"));
  if (job.state === "in_progress" && can("service.work")) others.push(opens("terminate"));
  if (job.state === "planned" && can("service.cancel")) others.push(opens("cancel"));

  if (!main.length && !others.length && !mayPart) return null;
  return (
    <div className="job-actions">
      {mayPart ? (
        <button type="button" className="link small" onClick={() => onOpen("material")}>
          {t(LABELS.material)}
        </button>
      ) : null}
      {main.map((action) => (
        <button key={action.key} type="button" className="secondary small" disabled={action.disabled} onClick={action.run}>
          {action.label}
        </button>
      ))}
      <JobMenu name={job.name} actions={others} />
      <ErrorMessage error={take.error ?? close.error} />
    </div>
  );
}

function JobMenu({ name, actions }: { name: string; actions: Action[] }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const close = useCallback(() => setOpen(false), []);
  useDismiss(open, close, root);
  if (actions.length === 0) return null;
  const label = `${t("cards.row_actions")}: ${name}`;
  return (
    <div className="row-menu" ref={root}>
      <button
        type="button"
        className="row-menu-button"
        aria-label={label}
        title={t("cards.row_actions")}
        aria-expanded={open}
        aria-haspopup="true"
        onClick={() => setOpen(!open)}
      >
        <MotionIcon name="more" size={16} />
      </button>
      {open ? (
        <div className="popup row-menu-pop" role="menu">
          {actions.map((action) => (
            <button
              key={action.key}
              type="button"
              role="menuitem"
              className="menu-row"
              disabled={action.disabled}
              onClick={() => {
                setOpen(false);
                action.run();
              }}
            >
              {action.label}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}

/** An action on a work, in a window over the card as on the page of an order. */
export function JobWindow({
  mode,
  op,
  job,
  zone,
  onClose,
}: {
  mode: JobMode;
  op: ServiceOperation;
  job: ServiceJob;
  zone: string;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  return (
    <Modal roomy title={`${t(LABELS[mode])}: ${job.name}`} onClose={onClose}>
      {mode === "material" ? (
        <AddMaterial op={op} job={job} onDone={onClose} />
      ) : (
        <JobForm mode={mode} vehicleCardId={op.vehicle_card_id} acceptedAt={op.accepted_at} job={job} zone={zone} prices={op.prices_shown} onDone={onClose} />
      )}
    </Modal>
  );
}

/** The button of the window says what it does; the others save what was changed. */
const SAID: Partial<Record<JobMode, string>> = {
  start: "service.start",
  complete: "service.complete",
  terminate: "service.terminate_job",
  cancel: "service.cancel_job",
};

/** What the form needs to know of a work. */
export type FormJob = Pick<
  ServiceJob,
  | "id"
  | "version"
  | "state"
  | "system_work"
  | "actual_start"
  | "actual_end"
  | "odometer"
  | "comment"
  | "price"
  | "currency"
  | "executor_id"
  | "contractor_id"
  | "contractor_cost"
>;

const PHOTOS_MAX = 10;

export function JobForm({
  mode,
  vehicleCardId,
  acceptedAt,
  job,
  zone,
  prices,
  reading,
  said = SAID[mode] ?? "common.save",
  whenRead = false,
  onDone,
}: {
  mode: Exclude<JobMode, "material">;
  vehicleCardId: string;
  acceptedAt: string | null;
  job: FormJob;
  zone: string;
  /** One who does not see the prices is not asked for them. */
  prices: boolean;
  /** The odometer: what it was read as during this service, and the last known reading. */
  reading?: { value: string; hint?: string };
  /** What the button says. */
  said?: string;
  /** The page behind the window does not take the answer: it is closed when the page is read again. */
  whenRead?: boolean;
  onDone: () => void;
}) {
  const { t } = useTranslation();
  const company = useCompany();
  const refresh = useOperationRefresh();
  const [held, hold] = useHeld();
  const executors = useExecutors(mode === "assign");
  // The values shown at the opening of the form: a correction sends only what was changed, so
  // that the seconds the form does not show and the odometer reading stay (§ 16.8.2).
  const [initial] = useState(() => ({
    at: toLocalInput(mode === "correct" && job.actual_end ? new Date(job.actual_end) : new Date(), zone),
    startAt: job.actual_start ? toLocalInput(new Date(job.actual_start), zone) : "",
    odometer: mode === "correct" && job.odometer ? String(Number(job.odometer)) : (reading?.value ?? ""),
    comment: mode === "correct" ? job.comment : "",
  }));
  const [at, setAt] = useState(initial.at);
  const [startAt, setStartAt] = useState(initial.startAt);
  const [odometer, setOdometer] = useState(initial.odometer);
  const [comment, setComment] = useState(initial.comment);
  const [reason, setReason] = useState("");
  const [amount, setAmount] = useState(job.price !== null ? String(Number(job.price)) : "");
  const [executor, setExecutor] = useState(job.executor_id ?? "");
  const [cost, setCost] = useState(job.contractor_cost !== null ? String(Number(job.contractor_cost)) : "");
  // § 16.5.4: the damages fixed by the work are chosen explicitly, with photos of the result.
  const [fixed, setFixed] = useState<FixedChoice[]>([]);
  // Of the done work, for the employees (customer's decision of 26.12.2026).
  const [photos, setPhotos] = useState<string[]>([]);
  const contractor = job.contractor_id !== null;
  // § 8.2.13: the system work «Odometer replacement» takes two readings instead of one.
  const replacement = job.system_work === "odometer_replacement";
  const [oldFinal, setOldFinal] = useState("");
  const [newStart, setNewStart] = useState("");
  const path = mode === "assign" ? "assign" : mode;
  const command = useCommand<Record<string, unknown>, Result>(`/c/${company.public_id}/service/jobs/${job.id}/${path}`);
  const number = (value: string) => value.trim().replace(",", ".") || null;

  async function submit(event: FormEvent) {
    event.preventDefault();
    const body: Record<string, unknown> = { expected_version: job.version };
    if (mode === "start") body.actual_start = notBefore(fromLocalInput(at, zone), acceptedAt);
    if (mode === "complete" || mode === "terminate") {
      body.actual_end = notBefore(fromLocalInput(at, zone), job.actual_start);
      body.comment = comment;
    }
    if (mode === "complete" && !replacement) body.odometer = number(odometer);
    if (mode === "complete" && replacement) {
      body.odometer_replacement = { old_final: number(oldFinal), new_start: number(newStart) };
    }
    if (mode === "complete" && fixed.length) body.fixed_damages = fixed;
    if (mode === "complete" && photos.length) body.photos = photos;
    if (contractor && prices && (mode === "complete" || mode === "terminate" || mode === "contractor-cost")) {
      body.contractor_cost = number(cost);
    }
    if (mode === "terminate" || mode === "cancel") body.reason = reason;
    if (mode === "price" || (mode === "terminate" && prices)) body.price = number(amount);
    if (mode === "assign") body.executor_id = executor || null;
    if (mode === "open") body.reason = reason;
    if (mode === "correct") {
      if (startAt && startAt !== initial.startAt) body.actual_start = fromLocalInput(startAt, zone);
      if (job.actual_end && at !== initial.at) body.actual_end = fromLocalInput(at, zone);
      if (job.state === "done" && odometer.trim() && odometer !== initial.odometer) body.odometer = number(odometer);
      if (comment !== initial.comment) body.comment = comment;
      body.reason = reason;
    }
    const result = await command.run(body);
    if (!result) return;
    if (whenRead) await hold(refresh(result));
    onDone();
    if (!whenRead) await refresh(result);
  }

  const fields: ReactNode[] = [];
  if (mode === "open") {
    fields.push(
      <p key="hint" className="muted small" style={{ flexBasis: "100%" }}>
        {t("service.open_job_hint")}
      </p>,
      <Field key="reason" label={t("service.reopen_reason")}>
        <input value={reason} onChange={(e) => setReason(e.target.value)} />
      </Field>,
    );
  }
  if (mode === "correct") {
    fields.push(
      <p key="hint" className="muted small" style={{ flexBasis: "100%" }}>
        {t("service.correct_hint")}
      </p>,
      <Field key="start" label={t("service.actual_start")}>
        <MomentField value={startAt} onChange={setStartAt} />
      </Field>,
      <Field key="end" label={t("service.actual_end")}>
        <MomentField value={at} onChange={setAt} />
      </Field>,
    );
    if (job.state === "done") {
      fields.push(
        <Field key="odometer" label={t("service.odometer")}>
          <input inputMode="decimal" value={odometer} onChange={(e) => setOdometer(e.target.value)} />
        </Field>,
      );
    }
    fields.push(
      <Field key="comment" label={t("service.comment")}>
        <input value={comment} onChange={(e) => setComment(e.target.value)} />
      </Field>,
      <Field key="reason" label={t("service.correct_reason")}>
        <input value={reason} onChange={(e) => setReason(e.target.value)} />
      </Field>,
    );
  }
  if (mode === "start" || mode === "complete" || mode === "terminate") {
    fields.push(
      <Field key="at" label={mode === "start" ? t("service.actual_start") : t("service.actual_end")}>
        <MomentField value={at} onChange={setAt} />
      </Field>,
    );
  }
  if (contractor && prices && (mode === "complete" || mode === "terminate" || mode === "contractor-cost")) {
    fields.push(
      <Field key="cost" label={`${t("service.contractor_cost")}, ${job.currency}`} hint={t("service.contractor_cost_hint")}>
        <input inputMode="decimal" value={cost} onChange={(e) => setCost(e.target.value)} />
      </Field>,
    );
  }
  if (mode === "complete") {
    fields.push(<FixedDamagesPicker key="fixed" vehicleCardId={vehicleCardId} value={fixed} onChange={setFixed} />);
    if (replacement) {
      fields.push(
        <OdometerReplacementFields
          key="replacement"
          vehicleCardId={vehicleCardId}
          at={at ? fromLocalInput(at, zone) : ""}
          oldFinal={oldFinal}
          newStart={newStart}
          onOldFinal={setOldFinal}
          onNewStart={setNewStart}
        />,
      );
    } else {
      fields.push(
        <Field key="odometer" label={t("service.odometer")} hint={contractor ? t("service.odometer_optional") : reading?.hint}>
          <input inputMode="decimal" value={odometer} onChange={(e) => setOdometer(e.target.value)} />
        </Field>,
      );
    }
  }
  if (mode === "terminate" || mode === "cancel") {
    fields.push(
      <Field key="reason" label={t("service.end_reason")}>
        <input value={reason} onChange={(e) => setReason(e.target.value)} />
      </Field>,
    );
  }
  if (mode === "terminate" && !prices) {
    fields.push(
      <p key="price" className="muted small" style={{ flexBasis: "100%" }}>
        {t("service.price_by_manager")}
      </p>,
    );
  }
  if (mode === "price" || (mode === "terminate" && prices)) {
    fields.push(
      <Field key="price" label={`${t("service.price")}, ${job.currency}`} hint={t("service.zero_hint")}>
        <input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
      </Field>,
    );
  }
  if (mode === "complete" || mode === "terminate") {
    fields.push(
      <Field key="comment" label={t("service.comment")}>
        <input value={comment} onChange={(e) => setComment(e.target.value)} />
      </Field>,
    );
  }
  if (mode === "complete") {
    fields.push(
      <div key="photos" style={{ flexBasis: "100%" }}>
        <span className="small muted">{t("service.work_photos")}</span>
        <WorkPhotos photos={photos} onRemove={(id) => setPhotos(photos.filter((p) => p !== id))} />
        <PhotoInput
          purpose="work_photo"
          secondary
          disabled={photos.length >= PHOTOS_MAX}
          onUploaded={(file) => setPhotos((before) => [...before, file.id])}
        />
      </div>,
    );
  }
  if (mode === "assign") {
    fields.push(
      <Field key="executor" label={t("service.executor")}>
        <select value={executor} onChange={(e) => setExecutor(e.target.value)}>
          <option value="">{t("service.no_executor")}</option>
          {(executors.data?.employees ?? []).map((e) => (
            <option key={e.id} value={e.id}>
              {e.name}
            </option>
          ))}
        </select>
      </Field>,
    );
  }
  const blocked =
    (mode === "complete" && !replacement && !contractor && !odometer.trim()) ||
    (mode === "complete" && replacement && (!oldFinal.trim() || !newStart.trim())) ||
    (mode === "contractor-cost" && !cost.trim()) ||
    (mode === "terminate" && !reason.trim()) ||
    (mode === "correct" && !reason.trim()) ||
    (mode === "open" && !reason.trim()) ||
    (mode === "price" && !amount.trim());
  return (
    <form className="row" onSubmit={submit}>
      {fields}
      <div className="actions">
        <button type="submit" className={mode === "terminate" || mode === "cancel" ? "danger" : ""} disabled={command.pending || held || blocked}>
          {t(said)}
        </button>
      </div>
      <ErrorMessage error={command.error} />
    </form>
  );
}

/** § 8.2.13: the last reading of the old odometer and the first of the new one; before saving the
 * resulting accumulated mileage is shown. */
function OdometerReplacementFields({
  vehicleCardId,
  at,
  oldFinal,
  newStart,
  onOldFinal,
  onNewStart,
}: {
  vehicleCardId: string;
  at: string;
  oldFinal: string;
  newStart: string;
  onOldFinal: (value: string) => void;
  onNewStart: (value: string) => void;
}) {
  const { t } = useTranslation();
  const company = useCompany();
  const clean = (value: string) => value.trim().replace(",", ".");
  const ready = Boolean(at && clean(oldFinal) && clean(newStart));
  const query = new URLSearchParams({ at, old_final: clean(oldFinal), new_start: clean(newStart) });
  const preview = useApi<{ preview: { accumulated: string; unit: string; conflicts: { measured_at: string; value: string }[] } }>(
    ["odometer-replacement", company.public_id, vehicleCardId, query.toString()],
    `/c/${company.public_id}/vehicles/${vehicleCardId}/odometer/replacement-preview?${query.toString()}`,
    ready,
  );
  const result = preview.data?.preview;
  return (
    <>
      <Field label={t("vehicles.replacement_old_final")}>
        <input inputMode="decimal" value={oldFinal} onChange={(e) => onOldFinal(e.target.value)} />
      </Field>
      <Field label={t("vehicles.replacement_new_start")}>
        <input inputMode="decimal" value={newStart} onChange={(e) => onNewStart(e.target.value)} />
      </Field>
      <p className="small" style={{ flexBasis: "100%" }}>
        {result ? (
          <>
            {t("vehicles.replacement_accumulated", { value: Number(result.accumulated), unit: t(`vehicles.unit_${result.unit}`) })}
            {result.conflicts.length ? (
              <span className="badge warn" style={{ marginLeft: 8 }}>
                {t("vehicles.replacement_conflicts", { values: result.conflicts.map((c) => Number(c.value)).join(", ") })}
              </span>
            ) : null}
          </>
        ) : (
          <span className="muted">{t("vehicles.replacement_hint")}</span>
        )}
      </p>
    </>
  );
}

/** Parts of a work: issued, returned unused, consumed; «done» consumes what is left (§ 16.5.1).
 * Everything is consumed or returned before the order closes (§ 16.7.3). */
function Materials({ op, job, zone }: { op: ServiceOperation; job: ServiceJob; zone: string }) {
  const items = op.materials.filter((m) => m.job_id === job.id);
  return (
    <div className="small job-materials">
      {items.map((m) => (
        <MaterialRow key={m.id} op={op} material={m} zone={zone} />
      ))}
      <RemovePart op={op} job={job} zone={zone} />
    </div>
  );
}

function AddMaterial({ op, job, onDone }: { op: ServiceOperation; job: ServiceJob; onDone: () => void }) {
  const { t } = useTranslation();
  const company = useCompany();
  const can = useCan();
  const refresh = useOperationRefresh();
  const [replaces, setReplaces] = useState("");
  const extra: Record<string, unknown> = { expected_version: job.version, ...(replaces ? { replaces_id: replaces } : {}) };
  return (
    <>
      <ReplacesPicker op={op} value={replaces} onChange={setReplaces} />
      <StockAdder
        path={`/c/${company.public_id}/service/jobs/${job.id}/materials`}
        title={t("service.add_material")}
        button={can("warehouse.issue") ? t("service.issue_material") : t("parts.plan_material")}
        extra={can("warehouse.issue") ? extra : { ...extra, plan: true }}
        alternatives={can("warehouse.issue") ? [{ button: t("parts.plan_material"), extra: { plan: true } }] : []}
        onAdded={async (result) => {
          if (result === null) return;
          onDone();
          await refresh(result as Result);
        }}
      />
      <p className="muted small">{t("parts.plan_hint")}</p>
    </>
  );
}

function MaterialRow({ op, material, zone }: { op: ServiceOperation; material: ServiceMaterial; zone: string }) {
  const { t } = useTranslation();
  const company = useCompany();
  const can = useCan();
  const refresh = useOperationRefresh();
  const warehouses = useWarehouseChoices();
  const [target, setTarget] = useState("");
  const [mode, setMode] = useState<"" | "return" | "consume" | "price">("");
  const [value, setValue] = useState("");
  const command = useCommand<Record<string, unknown>, Result>(
    `/c/${company.public_id}/service/materials/${material.id}/${mode || "return"}`,
  );
  const outstanding = Number(material.outstanding) > 0;
  const unit = t(`warehouse.unit_short_${material.unit}`);
  async function submit(event: FormEvent) {
    event.preventDefault();
    const amount = value.trim().replace(",", ".");
    const body: Record<string, unknown> = { expected_version: material.version };
    if (mode === "price") body.price = amount;
    else if (amount) body.quantity = amount;
    if (mode === "return" && target) body.target_context_id = target;
    const result = await command.run(body);
    if (result) {
      setMode("");
      setValue("");
      await refresh(result);
    }
  }
  return (
    <div>
      {material.item_name} {material.label ? <span className="muted">{material.label}</span> : null} ·{" "}
      {t("service.material_state", {
        quantity: Number(material.quantity),
        consumed: Number(material.consumed),
        returned: Number(material.returned),
        unit,
      })}{" "}
      {op.prices_shown ? (
        <>
          · {material.price === null ? t("service.price_unknown") : `${Number(material.price)} ${material.currency}`}
          {Number(material.price_per) !== 1 ? ` / ${Number(material.price_per)} ${unit}` : ""}
        </>
      ) : null}
      {outstanding ? <span className="badge warn">{t("service.material_outstanding", { quantity: Number(material.outstanding), unit })}</span> : null}{" "}
      <MaterialExtras op={op} material={material} zone={zone} />
      {outstanding && can("warehouse.issue") ? (
        <button type="button" className="link" onClick={() => setMode(mode === "return" ? "" : "return")}>
          {t("service.return_material")}
        </button>
      ) : null}{" "}
      {outstanding && can("service.work") ? (
        <button type="button" className="link" onClick={() => setMode(mode === "consume" ? "" : "consume")}>
          {t("service.consume_material")}
        </button>
      ) : null}{" "}
      {can("service.price") ? (
        <button type="button" className="link" onClick={() => setMode(mode === "price" ? "" : "price")}>
          {t("service.change_price")}
        </button>
      ) : null}
      {mode ? (
        <form className="row" onSubmit={submit}>
          <Field
            label={mode === "price" ? `${t("service.price")}, ${material.currency}` : t("service.quantity_unit", { unit })}
            hint={mode === "price" ? t("service.zero_hint") : t("service.all_outstanding")}
          >
            <input inputMode="decimal" value={value} onChange={(e) => setValue(e.target.value)} />
          </Field>
          {mode === "return" && can("warehouse.move") ? (
            <Field label={t("operations.return_to")} hint={t("operations.return_to_hint")}>
              <select value={target} onChange={(e) => setTarget(e.target.value)}>
                <option value="">{t("parts.same_warehouse")}</option>
                {warehouses
                  .filter((w) => w.context_id !== material.context_id)
                  .map((w) => (
                    <option key={w.context_id} value={w.context_id}>
                      {w.location_name}
                    </option>
                  ))}
              </select>
            </Field>
          ) : null}
          <div className="actions">
            <button type="submit" disabled={command.pending || (mode === "price" && !value.trim())}>
              {t("common.save")}
            </button>
          </div>
          <ErrorMessage error={command.error} />
        </form>
      ) : null}
    </div>
  );
}
