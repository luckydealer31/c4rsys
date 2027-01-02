/** Documents read into a card or an inspection that exists already (ТЗ § 25.9.4, stage 3): one or
 * several files are put into the queue, the page need not wait, and what was read is checked
 * beside the photo before it is written. */
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Fragment, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { api, ApiError, uploadFile, uploadPages } from "../api/client";
import { useApi } from "../api/queries";
import type { VehicleOptions } from "../api/types";
import { useCommand } from "../api/useCommand";
import { useCompany } from "../layout/CompanyShell";
import { countries } from "../pages/settings/CompanyProfilePage";
import {
  chosenGroups,
  firstDraft,
  kindOf,
  seemsForeign,
  toCheck,
  type DocumentReading,
  type Review,
  type Draft,
  type FieldRead,
  type ReviewGroup,
} from "./documentReview";
import { FileContent } from "./FilePreview";
import { DateField } from "./PeriodControl";
import { ErrorMessage, Field, IconButton, Info, Modal } from "./ui";

export type Task = "vehicle_paper" | "insurance" | "party_paper" | "dashboard" | "service_order";
export type Applied = { groups: Record<string, Record<string, string>>; keepFile: boolean; fileId: string };
type Answer = { available: boolean; recognitions: DocumentReading[] };

const PURPOSE = {
  vehicle_paper: "vehicle_paper",
  insurance: "vehicle_paper",
  party_paper: "party_paper",
  dashboard: "inspection_photo",
  service_order: "vehicle_paper",
} as const;
/** The sides and pages of one document joined into one file (the limits of the server). */
const PAGES: Record<Task, number> = { vehicle_paper: 5, insurance: 5, party_paper: 4, dashboard: 1, service_order: 5 };
/** Separate documents put at once (PROPOSAL, агент). */
const FILES = 10;
const POLL_MS = 2000;

const ADD: Record<string, string> = {
  dashboard: "document_reading.add_dashboard",
  service_order: "document_reading.add_service_order",
};
const STATE_BADGE: Record<string, string> = { ready: "warn", failed: "danger" };
const STATUS_BADGE: Record<string, string> = { proved: "ok", check: "warn", error: "danger", unread: "", edited: "" };

export function DocumentReader({
  target,
  tasks,
  onApplied,
  hideAdd = false,
}: {
  target: { type: string; id: string };
  tasks: readonly Task[];
  onApplied: (applied: Applied) => void | Promise<void>;
  /** The button is not drawn: the document is put from another place (`ReadFromFile`). */
  hideAdd?: boolean;
}) {
  const { t } = useTranslation();
  const company = useCompany();
  const client = useQueryClient();
  const base = `/c/${company.public_id}/recognitions`;
  const { key, query } = useReadings(target);
  const [adding, setAdding] = useState(false);
  const [opened, setOpened] = useState<string | null>(null);
  const act = useCommand<{ id: string; action: "retry" | "cancel" }, unknown>((body) => `${base}/${body.id}/${body.action}`);
  const refresh = () => client.invalidateQueries({ queryKey: key });
  const jobs = query.data?.recognitions ?? [];
  const job = jobs.find((j) => j.id === opened);
  if (!query.data?.available && jobs.length === 0) return null;
  if (hideAdd && jobs.length === 0) return null;

  async function run(id: string, action: "retry" | "cancel") {
    await act.run({ id, action });
    await refresh();
  }

  return (
    <div className="document-reader" data-testid="document-reader">
      {jobs.length ? (
        <ul className="plain" aria-live="polite" aria-label={t("document_reading.list")}>
          {jobs.map((j) => (
            <li key={j.id} className="document-reader-job">
              <span>
                {t(`document_reading.task_${j.task}`)}
                {j.file_name ? <span className="muted small"> · {j.file_name}</span> : null}
              </span>
              <span className={`badge ${STATE_BADGE[j.state] ?? ""}`}>{t(`document_reading.state_${j.state}`)}</span>
              {j.state === "ready" ? (
                <button type="button" onClick={() => setOpened(j.id)}>
                  {t("document_reading.check")}
                </button>
              ) : null}
              {j.state === "failed" ? (
                <button type="button" className="secondary" disabled={act.pending} onClick={() => void run(j.id, "retry")}>
                  {t("document_reading.retry")}
                </button>
              ) : null}
              <IconButton
                icon="trash"
                label={`${t("document_reading.drop")}: ${j.file_name || t(`document_reading.task_${j.task}`)}`}
                disabled={act.pending}
                onClick={() => void run(j.id, "cancel")}
              />
              {j.state === "failed" ? (
                <span className="error-text small document-reader-reason">
                  {t(`errors.${j.error.toLowerCase()}`, { defaultValue: t("errors.recognition_failed") })}
                </span>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
      <ErrorMessage error={act.error} />
      {query.data?.available && !hideAdd ? (
        <button type="button" className="secondary" onClick={() => setAdding(true)}>
          {t(ADD[tasks.length === 1 ? (tasks[0] ?? "") : ""] ?? "document_reading.add")}
        </button>
      ) : null}
      {adding ? (
        <Modal title={t("document_reading.add")} onClose={() => setAdding(false)}>
          <ReadFromFile target={target} tasks={tasks} onDone={() => setAdding(false)} />
        </Modal>
      ) : null}
      {job?.review ? (
        <Modal wide title={t(`document_reading.task_${job.task}`)} onClose={() => setOpened(null)}>
          <ReviewForm
            // Another one of the document is another form.
            key={`${job.id}:${job.review.variant}`}
            job={job}
            onRefused={refresh}
            onApplied={async (applied) => {
              setOpened(null);
              // The list first: what is written already is not offered for a check once more.
              await Promise.all([refresh(), onApplied(applied)]);
            }}
          />
        </Modal>
      ) : null}
    </div>
  );
}

type Target = { type: string; id: string };

function useReadings(target: Target) {
  const company = useCompany();
  const key = ["recognitions", company.public_id, target.type, target.id];
  const query = useQuery({
    queryKey: key,
    queryFn: () => api<Answer>(`/c/${company.public_id}/recognitions?target_type=${target.type}&target_id=${target.id}`),
    retry: false,
    // Asked again only while something is being read.
    refetchInterval: (q) =>
      q.state.data?.recognitions.some((j) => j.state === "queued" || j.state === "reading") ? POLL_MS : false,
  });
  return { key, query };
}

/** Whether documents of the target may be read at all. */
export function useReadingAvailable(target: Target): boolean {
  return Boolean(useReadings(target).query.data?.available);
}

/** The form that puts files into the queue of reading: it stands in the window of the reader
 * and in a form that adds a document by hand or from a file. */
export function ReadFromFile({ target, tasks, onDone }: { target: Target; tasks: readonly Task[]; onDone: () => void }) {
  const company = useCompany();
  const client = useQueryClient();
  const { key } = useReadings(target);
  return (
    <AddDocuments
      tasks={tasks}
      put={async (task, fileId, fileName) => {
        await api(`/c/${company.public_id}/recognitions`, {
          method: "POST",
          body: { task, target_type: target.type, target_id: target.id, file_id: fileId, file_name: fileName },
          idempotencyKey: crypto.randomUUID(),
        });
        await client.invalidateQueries({ queryKey: key });
      }}
      onDone={onDone}
    />
  );
}

function AddDocuments({
  tasks,
  put,
  onDone,
}: {
  tasks: readonly Task[];
  put: (task: Task, fileId: string, fileName: string) => Promise<void>;
  onDone: () => void;
}) {
  const { t } = useTranslation();
  const [task, setTask] = useState<Task>(tasks[0] ?? "vehicle_paper");
  const [files, setFiles] = useState<File[]>([]);
  const [apart, setApart] = useState(false);
  const [sent, setSent] = useState<number | null>(null);
  const [failed, setFailed] = useState<{ name: string; error: ApiError }[]>([]);
  const input = useRef<HTMLInputElement>(null);
  const single = task === "dashboard";
  // Only photos are joined into one document: a PDF has its pages already.
  const joinable = files.length > 1 && files.length <= PAGES[task] && files.every((f) => f.type.startsWith("image/"));
  const separate = !joinable || apart;
  const tooMany = files.length > FILES;

  async function send() {
    setFailed([]);
    setSent(0);
    const documents = separate ? files.map((f) => [f]) : [files];
    const refused: { name: string; error: ApiError; files: File[] }[] = [];
    for (const [n, pages] of documents.entries()) {
      const name = pages[0]?.name ?? "";
      try {
        const purpose = PURPOSE[task];
        const file = purpose === "inspection_photo" ? await uploadFile(purpose, pages[0] as File) : await uploadPages(purpose, pages);
        await put(task, file.id, name);
      } catch (caught) {
        refused.push({ name, error: caught instanceof ApiError ? caught : new ApiError(0, null), files: pages });
      }
      setSent(n + 1);
    }
    setSent(null);
    if (refused.length === 0) return onDone();
    // Those accepted are in the list already; only the refused ones stay here.
    setFailed(refused);
    setFiles(refused.flatMap((r) => r.files));
    if (input.current) input.current.value = "";
  }

  const total = separate ? files.length : 1;
  return (
    <form
      className="stack"
      onSubmit={(event) => {
        event.preventDefault();
        void send();
      }}
    >
      {tasks.length > 1 ? (
        <Field label={t("document_reading.task")}>
          <select value={task} onChange={(e) => setTask(e.target.value as Task)}>
            {tasks.map((code) => (
              <option key={code} value={code}>
                {t(`document_reading.task_${code}`)}
              </option>
            ))}
          </select>
        </Field>
      ) : null}
      <Field label={t("document_reading.files")} hint={t(`document_reading.hint_${task}`)}>
        <input
          ref={input}
          type="file"
          multiple={!single}
          accept={single ? "image/jpeg,image/png,image/webp" : "image/jpeg,image/png,image/webp,application/pdf"}
          onChange={(e) => {
            setFiles(Array.from(e.target.files ?? []));
            setFailed([]);
          }}
        />
      </Field>
      {joinable ? (
        <fieldset className="reading-group reading-several">
          <legend>{t("document_reading.several", { count: files.length })}</legend>
          <label>
            <input type="radio" name="several" checked={!apart} onChange={() => setApart(false)} /> {t("document_reading.one_document")}
          </label>
          <label>
            <input type="radio" name="several" checked={apart} onChange={() => setApart(true)} /> {t("document_reading.separate")}
          </label>
        </fieldset>
      ) : null}
      {tooMany ? <p className="error-text">{t("document_reading.too_many", { max: FILES })}</p> : null}
      {sent !== null ? (
        <p role="status">
          <progress value={sent} max={total} aria-label={t("document_reading.sending", { done: sent, total })} />{" "}
          {t("document_reading.sending", { done: sent, total })}
        </p>
      ) : null}
      {failed.map((f, n) => (
        <div key={n}>
          <strong className="small">{f.name}</strong>
          <ErrorMessage error={f.error} />
        </div>
      ))}
      <p className="muted small">{t("document_reading.outside")}</p>
      <div className="actions">
        <button type="submit" disabled={!files.length || tooMany || sent !== null}>
          {t("document_reading.read")}
        </button>
      </div>
    </form>
  );
}

const DOCUMENT_LABELS: Record<string, string> = {
  name: "vehicles.document_name",
  number: "vehicles.document_number",
  issued_by: "vehicles.document_issued_by",
  valid_from: "vehicles.document_valid_from",
  valid_until: "vehicles.document_valid_to",
};
const PERSON_DOCUMENT_LABELS: Record<string, string> = {
  type: "cards.document_type",
  number: "cards.series_number",
  country: "document_reading.country",
  issued_on: "profile.document_issued_on",
  expires_on: "profile.document_expires_on",
  issued_by: "cards.issued_by",
  categories: "profile.document_categories",
};

function labelKey(task: string, group: string, name: string): string {
  if (task === "dashboard") return `document_reading.${name}`;
  if (task === "party_paper") {
    if (group !== "card") return PERSON_DOCUMENT_LABELS[name] ?? name;
    return name === "country" ? "document_reading.country" : `cards.field_${name}`;
  }
  if (task === "service_order" && group !== "order") return `document_reading.field_${name}`;
  return group === "card" ? `vehicles.${name}` : (DOCUMENT_LABELS[name] ?? name);
}

const DATES = new Set(["birth_date", "issued_on", "expires_on", "valid_from", "valid_until", "measured_on", "done_on", "next_due_on"]);
const CHOICES: Record<string, [keyof VehicleOptions, string]> = {
  vehicle_type: ["vehicle_types", "vehicles.type_"],
  body_type: ["body_types", "vehicles.body."],
  fuel_type: ["fuel_types", "vehicles.fuel."],
  transmission: ["transmissions", "vehicles.gearbox."],
  drive: ["drives", "vehicles.drives."],
};
const ID_TYPES = ["passport", "national_id", "other"];

/** The lists of values with their names; null — a free text. */
function useChoices(task: string, given: Review["options"]) {
  const { t, i18n } = useTranslation();
  const options = useApi<VehicleOptions>(["vehicle-options"], "/catalog/vehicle-options", task === "vehicle_paper");
  return (name: string): { code: string; name: string }[] | null => {
    const values = given[name];
    if (values) return values.map((v) => ({ code: v.code, name: v.name || t(`document_reading.option_${v.code}`) }));
    if (name === "country" || name === "plate_country") return countries(i18n.language);
    if (name === "type") return ID_TYPES.map((code) => ({ code, name: t(`cards.document_${code}`) }));
    const choice = CHOICES[name];
    if (!choice) return null;
    return ((options.data?.[choice[0]] as string[] | undefined) ?? []).map((code) => ({ code, name: t(`${choice[1]}${code}`) }));
  };
}

const NOTHING: Review = { groups: [], warnings: [], version: 0, keepable: false, options: {}, notes: [], variants: [], variant: "" };

function ReviewForm({
  job,
  onRefused,
  onApplied,
}: {
  job: DocumentReading;
  onRefused: () => Promise<void>;
  onApplied: (applied: Applied) => Promise<void>;
}) {
  const { t, i18n } = useTranslation();
  const company = useCompany();
  const review = job.review ?? NOTHING;
  const choicesOf = useChoices(job.task, review.options);
  const [draft, setDraft] = useState<Draft>(() => firstDraft(review));
  // Of a document of a card its data are what is needed: a copy is kept when the employee says so
  // (customer's decision of 29.12.2026). An order of a service and a photo of an inspection are
  // records by themselves.
  const record = job.task === "service_order" || job.task === "dashboard";
  const [keepFile, setKeepFile] = useState(record && review.keepable && !seemsForeign(review));
  const [picked, setPicked] = useState(review.variant);
  const choose = useCommand<{ variant: string }, unknown>(`/c/${company.public_id}/recognitions/${job.id}/choose`);
  const apply = useCommand<Record<string, unknown>, unknown>(`/c/${company.public_id}/recognitions/${job.id}/apply`);
  const groups = chosenGroups(review, draft);
  const firstPart = review.groups.find((g) => kindOf(g.name) === "part");
  // The file is kept with the record of the document, when the document is recorded.
  const mayKeep = review.keepable && (job.task !== "service_order" || (draft.taken["order"] ?? false));
  const nothing = Object.keys(groups).length === 0;
  // The photo alone may be kept only in the card of a person or a company.
  const photoOnly = job.task === "party_paper" && keepFile;

  /** Shown as chosen at once; the data of the chosen one come from the server. */
  async function pick(variant: string) {
    setPicked(variant);
    if ((await choose.run({ variant })) === null) setPicked(review.variant);
    await onRefused();
  }

  async function submit() {
    const done = await apply.run({ groups, keep_file: keepFile && mayKeep, expected_version: review.version });
    // A card changed meanwhile: its new values stand beside the entered ones.
    if (done === null) return onRefused();
    await onApplied({ groups, keepFile: keepFile && mayKeep, fileId: job.file_id });
  }

  const shown = (name: string, value: string) => {
    if (!value) return "";
    if (DATES.has(name)) return new Date(`${value}T00:00:00`).toLocaleDateString(i18n.language);
    return choicesOf(name)?.find((c) => c.code === value)?.name ?? value;
  };

  function row(group: ReviewGroup, field: FieldRead) {
    const key = `${group.name}.${field.name}`;
    const value = draft.values[key] ?? "";
    const label = t(labelKey(job.task, group.name, field.name));
    const status = value !== field.value ? "edited" : field.status;
    const set = (next: string) =>
      setDraft((d) => ({
        values: { ...d.values, [key]: next },
        // A corrected value is meant to be written.
        taken: group.whole ? d.taken : { ...d.taken, [key]: true },
      }));
    const list = choicesOf(field.name);
    return (
      <div key={key} className="reading-field" data-testid={`read-${key}`}>
        <div className="reading-field-head">
          {group.whole ? (
            <span>{label}</span>
          ) : (
            <label>
              <input
                type="checkbox"
                checked={draft.taken[key] ?? false}
                onChange={(e) => setDraft((d) => ({ ...d, taken: { ...d.taken, [key]: e.target.checked } }))}
              />{" "}
              {label}
            </label>
          )}
          {field.name === "trip" ? null : (
            <span className={`badge ${STATUS_BADGE[status] ?? ""}`}>{t(`document_reading.status_${status}`)}</span>
          )}
        </div>
        {field.name === "trip" ? (
          <p>{value || "—"}</p>
        ) : DATES.has(field.name) ? (
          <DateField label={label} value={value} onChange={set} />
        ) : list ? (
          <select aria-label={label} value={value} onChange={(e) => set(e.target.value)}>
            <option value="">—</option>
            {list.map((c) => (
              <option key={c.code} value={c.code}>
                {c.name}
              </option>
            ))}
          </select>
        ) : (
          <input aria-label={label} value={value} maxLength={500} onChange={(e) => set(e.target.value)} />
        )}
        {field.current && field.current.toLowerCase() !== value.toLowerCase() ? (
          <p className="muted small">{t("document_reading.current", { value: shown(field.name, field.current) })}</p>
        ) : null}
        {field.code && field.code.startsWith("vin_") ? <p className="error-text small">{t(`read_doubts.${field.code}`)}</p> : null}
      </div>
    );
  }

  return (
    <div className="reading-review">
      <div className="reading-review-file" tabIndex={0} role="region" aria-label={t("document_reading.file")}>
        <FileContent path={`/files/${job.file_id}`} name={job.file_name || t("document_reading.file")} />
      </div>
      <form
        className="stack"
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        {review.variants.length ? (
          <fieldset className="reading-group reading-several" data-testid="reading-variants" disabled={choose.pending}>
            <legend>{t("document_reading.whose")}</legend>
            {review.variants.map((v) => (
              <label key={v.code}>
                <input
                  type="radio"
                  name="variant"
                  checked={v.code === picked}
                  onChange={() => void pick(v.code)}
                />{" "}
                {v.name}
              </label>
            ))}
            <ErrorMessage error={choose.error} />
          </fieldset>
        ) : null}
        {review.warnings.length ? (
          <div className="alert warn small" data-testid="reading-warnings">
            {review.warnings.map((w) => (
              <div key={`${w.code}:${w.value}`}>
                {t(w.code.startsWith("mrz_") ? `read_doubts.${w.code}` : `document_reading.warning_${w.code}`, {
                  value: w.code === "document_expired" ? shown("valid_until", w.value) : w.value,
                })}
              </div>
            ))}
          </div>
        ) : null}
        {review.notes.length ? (
          <dl className="facts small" data-testid="reading-notes">
            {review.notes.map((n) => (
              <Fragment key={n.code}>
                <dt>{t(`document_reading.note_${n.code}`)}</dt>
                <dd>{n.value}</dd>
              </Fragment>
            ))}
          </dl>
        ) : null}
        {review.groups.map((group) => {
          const title = `${t(`document_reading.group_${kindOf(group.name)}`)}${group.title ? `: ${group.title}` : ""}`;
          // A work of the catalog keeps its own name: only a new one is named here.
          const named = kindOf(group.name) !== "work" || draft.values[`${group.name}.work`] === "new";
          const fields = toCheck(group).filter((f) => named || f.name !== "name");
          const agreed = group.whole ? [] : group.fields.filter((f) => f.value && !fields.includes(f));
          const unread = group.whole ? [] : group.fields.filter((f) => !f.value);
          const names = (list: FieldRead[]) => list.map((f) => t(labelKey(job.task, group.name, f.name))).join(", ");
          return (
            <fieldset key={group.name} className="reading-group">
              <legend>
                {group.whole && job.task !== "dashboard" ? (
                  <label>
                    <input
                      type="checkbox"
                      checked={draft.taken[group.name] ?? false}
                      onChange={(e) => setDraft((d) => ({ ...d, taken: { ...d.taken, [group.name]: e.target.checked } }))}
                    />{" "}
                    {title}
                  </label>
                ) : (
                  title
                )}
              </legend>
              {kindOf(group.name) === "part" && draft.taken[group.name] && group === firstPart ? (
                <p className="small muted">{t("document_reading.part_hint")}</p>
              ) : null}
              {!group.whole && fields.length === 0 ? <p className="muted">{t("document_reading.nothing_new")}</p> : null}
              {!group.whole || job.task === "dashboard" || draft.taken[group.name] ? fields.map((f) => row(group, f)) : null}
              {agreed.length ? <p className="small muted">{t("document_reading.agreed", { fields: names(agreed) })}</p> : null}
              {unread.length ? <p className="small muted">{t("document_reading.unread", { fields: names(unread) })}</p> : null}
            </fieldset>
          );
        })}
        {mayKeep ? (
          <label>
            <input type="checkbox" checked={keepFile} onChange={(e) => setKeepFile(e.target.checked)} />{" "}
            {t(job.task === "dashboard" ? "document_reading.keep_photo" : record ? "document_reading.keep_file" : "document_reading.keep_copy")}
            {record ? null : <Info text={t("document_reading.keep_copy_hint")} />}
          </label>
        ) : null}
        <ErrorMessage error={apply.error} />
        <div className="actions">
          <button type="submit" disabled={apply.pending || (nothing && !photoOnly)}>
            {t(job.task === "dashboard" ? "document_reading.apply_dashboard" : "document_reading.apply")}
          </button>
        </div>
      </form>
    </div>
  );
}
