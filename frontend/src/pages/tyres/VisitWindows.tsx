import { useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";

import type { TyreBoard, TyreCatalog, TyreJob, TyreVisit } from "../../api/types";
import { useCommand } from "../../api/useCommand";
import { MomentField, openingTime } from "../../components/MomentField";
import { ErrorMessage, Field, Loading, Modal } from "../../components/ui";
import { useCompany } from "../../layout/CompanyShell";
import { companyToday, fromLocalInput, toLocalInput } from "../../time";
import { useLocations } from "../settings/LocationsPage";
import { CompositionFields, worksFor } from "./Composition";
import { tyreLocations, useTyreExecutors, useVisitRefresh, zoneOf } from "./hooks";
import { chosenOf, compositionBody } from "./price";
import { freePosts, hasTwo, jobText } from "./words";

type Step = "arrive" | "start" | "queue" | "plan" | "composition" | "executors" | "price" | "finish" | "cancel" | "reopen";

/** One command over a visit; what it changes is read again. */
export function useVisitStep(visit: Pick<TyreVisit, "id" | "version">, step: Step) {
  const company = useCompany();
  const refresh = useVisitRefresh();
  const command = useCommand<Record<string, unknown>, { visit: TyreVisit }>(`/c/${company.public_id}/tyres/visits/${visit.id}/${step}`);
  return {
    ...command,
    async go(body: Record<string, unknown> = {}): Promise<boolean> {
      const result = await command.run({ expected_version: visit.version, ...body });
      // A refusal may come of what somebody else has done meanwhile: the page shows it as it is now.
      await refresh();
      return result !== null;
    },
  };
}

type WindowProps = { visit: TyreVisit; onClose: () => void };

function title(visit: TyreVisit, text: string): string {
  return `${text}: ${visit.vehicle_name}`;
}

/** Onto which of the free posts the vehicle goes. */
export function PostWindow({ visit, board, onClose }: WindowProps & { board: TyreBoard }) {
  const { t } = useTranslation();
  const start = useVisitStep(visit, "start");
  const free = freePosts(board);
  return (
    <Modal centered title={title(visit, t("tyres.to_post"))} onClose={onClose}>
      <div className="stack">
        {free.length === 0 ? <p className="muted">{t("tyres.all_taken")}</p> : null}
        <div className="chips">
          {free.map((post) => (
            <button key={post.id} type="button" disabled={start.pending} onClick={() => void start.go({ post_id: post.id }).then((ok) => (ok ? onClose() : undefined))}>
              {post.name}
            </button>
          ))}
        </div>
        <ErrorMessage error={start.error} />
      </div>
    </Modal>
  );
}

/** Who has done the works. Several may have done one of them (customer's decision of 26.12.2026);
 * whoever finishes is offered as the executor and may take themself off. */
export function FinishWindow({ visit, onClose }: WindowProps) {
  const { t } = useTranslation();
  const executors = useTyreExecutors();
  const finish = useVisitStep(visit, "finish");
  const bare = visit.jobs.filter((job) => job.executors.length === 0);
  const [chosen, setChosen] = useState<string[] | null>(null);
  const me = executors.data?.me;
  const who = chosen ?? (me ? [me] : []);
  return (
    <Modal title={title(visit, t("tyres.finish"))} onClose={onClose}>
      <form
        className="stack"
        onSubmit={(event) => {
          event.preventDefault();
          void finish.go({ executor_ids: bare.length ? who : [] }).then((ok) => (ok ? onClose() : undefined));
        }}
      >
        <ul className="tyre-done">
          {visit.jobs.map((job) => (
            <li key={job.id}>
              {jobText(job, hasTwo(visit))}
              {job.executors.length ? <span className="muted"> — {job.executors.map((e) => e.name).join(", ")}</span> : null}
            </li>
          ))}
        </ul>
        {bare.length ? (
          <>
            <p className="muted small">{t(bare.length === visit.jobs.length ? "tyres.who_did" : "tyres.who_did_rest")}</p>
            {executors.data ? <People people={executors.data.employees} value={who} onChange={setChosen} /> : <Loading />}
          </>
        ) : null}
        <ErrorMessage error={finish.error} />
        <div className="actions">
          <button type="submit" disabled={finish.pending || (bare.length > 0 && who.length === 0)}>
            {t("tyres.finish")}
          </button>
        </div>
      </form>
    </Modal>
  );
}

/** Of one work, or of the whole visit at once. */
export function ExecutorsWindow({ visit, job, onClose }: WindowProps & { job?: TyreJob }) {
  const { t } = useTranslation();
  const executors = useTyreExecutors();
  const save = useVisitStep(visit, "executors");
  const [chosen, setChosen] = useState<string[]>((job ?? visit.jobs[0])?.executors.map((e) => e.id) ?? []);
  return (
    <Modal title={job ? `${t("tyres.executors")}: ${job.name}` : title(visit, t("tyres.executors"))} onClose={onClose}>
      <form
        className="stack"
        onSubmit={(event) => {
          event.preventDefault();
          void save.go({ job_id: job?.id ?? null, executor_ids: chosen }).then((ok) => (ok ? onClose() : undefined));
        }}
      >
        {executors.data ? <People people={executors.data.employees} value={chosen} onChange={setChosen} /> : <Loading />}
        <ErrorMessage error={save.error} />
        <div className="actions">
          <button type="submit" disabled={save.pending}>
            {t("common.save")}
          </button>
        </div>
      </form>
    </Modal>
  );
}

function People({ people, value, onChange }: { people: { id: string; name: string }[]; value: string[]; onChange: (value: string[]) => void }) {
  const { t } = useTranslation();
  return (
    <div className="chips" role="group" aria-label={t("tyres.executors")}>
      {people.map((p) => {
        const on = value.includes(p.id);
        return (
          <button key={p.id} type="button" className="toggle-chip" aria-pressed={on} onClick={() => onChange(on ? value.filter((id) => id !== p.id) : [...value, p.id])}>
            {p.name}
          </button>
        );
      })}
    </div>
  );
}

export function CompositionWindow({ visit, catalog, onClose }: WindowProps & { catalog: TyreCatalog }) {
  const { t } = useTranslation();
  const save = useVisitStep(visit, "composition");
  const [value, setValue] = useState(() => chosenOf(visit));
  const works = worksFor(catalog, visit);
  return (
    <Modal roomy title={title(visit, t("tyres.works"))} onClose={onClose}>
      <form
        className="stack"
        onSubmit={(event) => {
          event.preventDefault();
          void save.go(compositionBody(works, value)).then((ok) => (ok ? onClose() : undefined));
        }}
      >
        <CompositionFields catalog={catalog} locationId={visit.location_id} value={value} onChange={setValue} visit={visit} />
        <ErrorMessage error={save.error} />
        <div className="actions">
          <button type="submit" disabled={save.pending}>
            {t("common.save")}
          </button>
        </div>
      </form>
    </Modal>
  );
}

/** The price of a line as agreed; taken off, the line has the price of the table again. */
export function PriceWindow({ visit, job, onClose }: WindowProps & { job: TyreJob }) {
  const { t } = useTranslation();
  const save = useVisitStep(visit, "price");
  const [price, setPrice] = useState(job.price ?? "");
  const put = (value: string | null) => void save.go({ job_id: job.id, price: value }).then((ok) => (ok ? onClose() : undefined));
  return (
    <Modal title={`${t("tyres.price")}: ${jobText(job, hasTwo(visit))}`} onClose={onClose}>
      <form
        className="stack"
        onSubmit={(event: FormEvent) => {
          event.preventDefault();
          put(price.trim().replace(",", "."));
        }}
      >
        <Field label={`${t("tyres.price_line")}, ${job.currency}`} hint={t("tyres.price_line_hint")}>
          <input inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} />
        </Field>
        <ErrorMessage error={save.error} />
        <div className="actions">
          <button type="submit" disabled={save.pending || !price.trim()}>
            {t("common.save")}
          </button>
          {job.manual_price ? (
            <button type="button" className="secondary" disabled={save.pending} onClick={() => put(null)}>
              {t("tyres.price_of_table")}
            </button>
          ) : null}
        </div>
      </form>
    </Modal>
  );
}

export function PlanWindow({ visit, catalog, onClose }: WindowProps & { catalog: TyreCatalog }) {
  const { t } = useTranslation();
  const company = useCompany();
  const locations = useLocations();
  const place = tyreLocations(locations.data?.locations).find((l) => l.id === visit.location_id);
  const zone = zoneOf(place, company);
  const save = useVisitStep(visit, "plan");
  const [start, setStart] = useState(visit.planned_start ? toLocalInput(new Date(visit.planned_start), zone) : "");
  const [end, setEnd] = useState(visit.planned_end ? toLocalInput(new Date(visit.planned_end), zone) : "");
  const [postId, setPostId] = useState(visit.post_id ?? "");
  const [note, setNote] = useState(visit.note);
  const posts = catalog.posts.filter((p) => p.location_id === visit.location_id && p.state === "active");
  const opening = (day: string) => openingTime(place ? [place] : [], "tyres", day);
  return (
    <Modal roomy title={title(visit, t("tyres.appointment"))} onClose={onClose}>
      <form
        className="stack"
        onSubmit={(event) => {
          event.preventDefault();
          void save
            .go({ planned_start: fromLocalInput(start, zone), planned_end: fromLocalInput(end, zone), post_id: postId || null, note: note.trim() })
            .then((ok) => (ok ? onClose() : undefined));
        }}
      >
        <div className="row thirds">
          <Field label={t("tyres.starts")}>
            <MomentField value={start} onChange={setStart} today={companyToday(zone)} opening={opening} />
          </Field>
          <Field label={t("tyres.ends")}>
            <MomentField value={end} onChange={setEnd} today={companyToday(zone)} opening={opening} />
          </Field>
          {posts.length ? (
            <Field label={t("tyres.post")}>
              <select value={postId} onChange={(e) => setPostId(e.target.value)}>
                <option value="">{t("tyres.any_post")}</option>
                {posts.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </Field>
          ) : null}
        </div>
        <Field label={t("tyres.note")}>
          <input value={note} maxLength={2000} onChange={(e) => setNote(e.target.value)} />
        </Field>
        <ErrorMessage error={save.error} />
        <div className="actions">
          <button type="submit" disabled={save.pending || !start || !end}>
            {t("common.save")}
          </button>
        </div>
      </form>
    </Modal>
  );
}

/** A visit is cancelled, or opened again after «Done» — with a reason. */
export function ReasonWindow({ visit, step, onClose }: WindowProps & { step: "cancel" | "reopen" }) {
  const { t } = useTranslation();
  const save = useVisitStep(visit, step);
  const [reason, setReason] = useState("");
  return (
    <Modal title={title(visit, t(`tyres.${step}`))} onClose={onClose}>
      <form
        className="stack"
        onSubmit={(event) => {
          event.preventDefault();
          void save.go({ reason: reason.trim() }).then((ok) => (ok ? onClose() : undefined));
        }}
      >
        <p className="muted small">{t(`tyres.${step}_hint`)}</p>
        <Field label={t("tyres.reason")}>
          <textarea rows={2} value={reason} onChange={(e) => setReason(e.target.value)} />
        </Field>
        <ErrorMessage error={save.error} />
        <div className="actions">
          <button type="submit" className={step === "cancel" ? "danger" : undefined} disabled={save.pending || !reason.trim()}>
            {t(`tyres.${step}`)}
          </button>
        </div>
      </form>
    </Modal>
  );
}
