/** Documents uploaded without saying what they are (ТЗ § 25.9.4, stage 5): the system tells the
 * kind, finds the records and offers what can be done. Every action is begun by the employee,
 * goes apart from the others and is done once by the form or the check of its own section. */
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { Link, useNavigate } from "react-router";

import { api, ApiError } from "../../api/client";
import { useCommand } from "../../api/useCommand";
import { AddDocuments, ReviewForm } from "../../components/DocumentReader";
import type { DocumentReading } from "../../components/documentReview";
import { Card, ErrorMessage, Field, Loading, Modal } from "../../components/ui";
import { companyPath, useCompany } from "../../layout/CompanyShell";
import { hitDetail, hitTitle, type SearchHit } from "../search/SearchPage";
import {
  actionKey,
  doneCount,
  formPath,
  recordPath,
  TYPE_OF_HIT,
  type InboxDocument,
  type Offer,
} from "./inbox";

type Answer = { available: boolean; waiting: number; kinds: string[]; documents: InboxDocument[] };
type Changed = { document: InboxDocument; file_id: string | null };
type Refusal = { code: string; params: Record<string, unknown> };
const POLL_MS = 2000;
const BADGE: Record<string, string> = { ready: "warn", failed: "danger", done: "ok" };
/** Where a draft made of the file is made, and where it waits. */
const DRAFTS: Record<string, [endpoint: string, page: string]> = {
  expense_draft: ["/expense-drafts", "/finance?tab=drafts"],
  bank_transfer: ["/bank-transfers", "/finance?do=bank"],
};

const reads = (state: string | undefined) => state === "queued" || state === "reading";

export function UploadPage() {
  const { t } = useTranslation();
  const company = useCompany();
  const client = useQueryClient();
  const base = `/c/${company.public_id}/inbox`;
  const query = useQuery({
    queryKey: ["inbox", company.public_id, "list"],
    queryFn: () => api<Answer>(base),
    retry: false,
    refetchInterval: (q) =>
      q.state.data?.documents.some((d) => reads(d.state) || d.offers.some((o) => reads(o.step?.state))) ? POLL_MS : false,
  });
  const [round, setRound] = useState(0);
  const refresh = () => client.invalidateQueries({ queryKey: ["inbox", company.public_id] });

  if (!query.data) {
    return <div className="page">{query.error ? <ErrorMessage error={query.error as ApiError} /> : <Loading />}</div>;
  }
  return (
    <div className="page stack upload-page">
      <h1>{t("inbox.title")}</h1>
      <p className="muted">{t("inbox.about")}</p>
      {query.data.available ? (
        <Card>
          <AddDocuments
            key={round}
            tasks={["any"]}
            put={async (_task, fileId, fileName) => {
              await api(base, {
                method: "POST",
                body: { file_id: fileId, file_name: fileName },
                idempotencyKey: crypto.randomUUID(),
              });
              await refresh();
            }}
            onDone={() => setRound((n) => n + 1)}
          />
        </Card>
      ) : (
        <p>{t("errors.recognition_not_configured")}</p>
      )}
      <div className="stack" aria-live="polite">
        {query.data.documents.map((d) => (
          <DocumentCard key={d.id} document={d} kinds={query.data.kinds} refresh={refresh} />
        ))}
      </div>
    </div>
  );
}

function DocumentCard({ document, kinds, refresh }: { document: InboxDocument; kinds: string[]; refresh: () => Promise<void> }) {
  const { t, i18n } = useTranslation();
  const company = useCompany();
  const base = `/c/${company.public_id}/inbox/${document.id}`;
  const change = useCommand<Record<string, unknown> & { what: string }, Changed>((body) => `${base}/${body.what}`);
  const [closing, setClosing] = useState(false);
  const title = document.found.find((f) => f.code === "title")?.value;
  const facts = document.found.filter((f) => f.code !== "title");
  const done = doneCount(document);

  async function run(what: string, body: Record<string, unknown> = {}) {
    await change.run({ what, ...body });
    // After a refusal too: what has changed meanwhile is shown.
    await refresh();
  }

  return (
    <section className="card upload-document" data-testid="upload-document">
      <header>
        <h2>{document.kind ? t(`inbox.kind_${document.kind}`) : document.file_name || t("document_reading.file")}</h2>
        {document.state === "ready" ? null : (
          <span className={`badge ${BADGE[document.state] ?? ""}`}>{t(`document_reading.state_${document.state}`)}</span>
        )}
        <a href={`/api/files/${document.file_id}`} target="_blank" rel="noreferrer" className="small">
          {document.kind && document.file_name ? document.file_name : t("inbox.open_file")}
        </a>
      </header>
      {document.state === "failed" ? (
        <div className="actions">
          <span className="error-text small">
            {t(`errors.${document.error.toLowerCase()}`, { defaultValue: t("errors.recognition_failed") })}
          </span>
          <button type="button" className="secondary" disabled={change.pending} onClick={() => void run("retry")}>
            {t("document_reading.retry")}
          </button>
        </div>
      ) : null}
      {document.state === "ready" ? (
        <>
          {document.repeated_at ? (
            <p className="alert warn small">
              {t("inbox.repeated", { when: new Date(document.repeated_at).toLocaleString(i18n.language) })}
            </p>
          ) : null}
          {title || facts.length ? (
            <dl className="facts small">
              {title ? (
                <>
                  <dt>{t("inbox.found_title")}</dt>
                  <dd>{title}</dd>
                </>
              ) : null}
              {facts.map((f) => (
                <div key={f.code} style={{ display: "contents" }}>
                  <dt>{t(`inbox.found_${f.code}`)}</dt>
                  <dd>{f.code.endsWith("_date") ? new Date(`${f.value}T00:00:00`).toLocaleDateString(i18n.language) : f.value}</dd>
                </div>
              ))}
            </dl>
          ) : null}
          <Field label={t("inbox.kind")}>
            <select
              value={document.kind}
              disabled={change.pending}
              onChange={(e) => void run("kind", { kind: e.target.value })}
            >
              {kinds.map((k) => (
                <option key={k} value={k}>
                  {t(`inbox.kind_${k}`)}
                </option>
              ))}
            </select>
          </Field>
          {document.offers.length ? (
            <>
              <p className="small muted">
                {done ? t("inbox.done_count", { done }) : t("inbox.offers")}
              </p>
              <ul className="upload-offers">
                {document.offers.map((offer, n) => (
                  <OfferRow
                    key={actionKey(offer)}
                    offer={offer}
                    // Once for the action: another record is chosen under its last line.
                    pick={offer.searched.length > 0 && document.offers[n + 1]?.action !== offer.action}
                    act={(target) =>
                      change.run({ what: "act", action: offer.action, target_type: target?.type ?? "", target_id: target?.id ?? null })
                    }
                    busy={change.pending}
                    refresh={refresh}
                  />
                ))}
              </ul>
            </>
          ) : (
            <p>{t(document.kind === "other" ? "inbox.nothing_other" : "inbox.nothing")}</p>
          )}
        </>
      ) : null}
      <ErrorMessage error={change.error} />
      <div className="actions">
        <button
          type="button"
          className="secondary"
          disabled={change.pending}
          onClick={() => (document.offers.some((o) => o.step) ? setClosing(true) : void run("close"))}
        >
          {t("inbox.close")}
        </button>
      </div>
      {closing ? (
        <Modal title={t("inbox.close")} onClose={() => setClosing(false)}>
          <p>{t("inbox.close_about")}</p>
          <div className="actions">
            <button type="button" disabled={change.pending} onClick={() => void run("close")}>
              {t("inbox.close")}
            </button>
          </div>
        </Modal>
      ) : null}
    </section>
  );
}

function OfferRow({
  offer,
  pick,
  act,
  busy,
  refresh,
}: {
  offer: Offer;
  pick: boolean;
  act: (target: { type: string; id: string } | null) => Promise<Changed | null>;
  busy: boolean;
  refresh: () => Promise<void>;
}) {
  const { t } = useTranslation();
  const company = useCompany();
  const navigate = useNavigate();
  const [checking, setChecking] = useState<DocumentReading | null>(null);
  const [picking, setPicking] = useState(false);
  const [refusal, setRefusal] = useState<Refusal | null>(null);
  const draft = DRAFTS[offer.action];
  const make = useCommand<{ file_id: string }, { refusal: Refusal | null }>(`/c/${company.public_id}${draft?.[0] ?? ""}`);
  const step = offer.step;
  const state = step?.state;
  const working = busy || make.pending;
  const chosen = offer.target?.by.includes("chosen") ?? false;

  async function begin(target: { type: string; id: string } | null) {
    setRefusal(null);
    const changed = await act(target);
    if (!changed) return refresh();
    if (offer.way === "open" && changed.file_id) {
      await navigate(companyPath(company, formPath(offer.action, changed.file_id)));
      return;
    }
    if (offer.way === "make" && changed.file_id) {
      const made = await make.run({ file_id: changed.file_id });
      setRefusal(made?.refusal ?? null);
    }
    setPicking(false);
    await refresh();
  }

  const made = step?.made ?? (state === "done" && offer.target ? offer.target : null);
  const path = made ? (draft?.[1] ?? recordPath(made.type, made.id)) : "";
  const button = () => {
    if (offer.blocked) return null;
    if (state === "done") {
      return path ? <Link to={companyPath(company, path)}>{t("inbox.open_record")}</Link> : null;
    }
    if (offer.way === "go") {
      return (
        <Link className="button secondary" to={companyPath(company, formPath(offer.action, offer.target?.id ?? ""))}>
          {t(`inbox.do_${offer.action}`)}
        </Link>
      );
    }
    if (state === "ready" && step?.reading) {
      return (
        <button type="button" onClick={() => setChecking(step.reading)}>
          {t("document_reading.check")}
        </button>
      );
    }
    if (reads(state)) return null;
    return (
      <button type="button" className="secondary" disabled={working} onClick={() => void begin(offer.target)}>
        {make.pending ? t("document_reading.state_reading") : t(step ? "inbox.go_on" : `inbox.do_${offer.action}`)}
      </button>
    );
  };

  return (
    <li className="upload-offer" data-testid={`offer-${offer.action}`}>
      <div className="upload-offer-text">
        <strong>{t(`inbox.action_${offer.action}`)}</strong>
        {offer.target ? (
          <p className="small">
            {recordPath(offer.target.type, offer.target.id) ? (
              <Link to={companyPath(company, recordPath(offer.target.type, offer.target.id))}>{offer.target.label || "—"}</Link>
            ) : (
              offer.target.label
            )}{" "}
            <span className="muted">
              {t(`inbox.type_${offer.target.type}`)}
              {chosen ? ` · ${t("inbox.by_chosen")}` : offer.target.by.length ? ` · ${t("inbox.by", { what: offer.target.by.map((c) => t(`inbox.by_${c}`)).join(", ") })}` : ""}
            </span>
          </p>
        ) : null}
        {offer.target?.differs.length ? (
          <p className="error-text small">{t("inbox.differs", { what: offer.target.differs.map((c) => t(`inbox.by_${c}`)).join(", ") })}</p>
        ) : null}
        {offer.blocked ? (
          <p className="small muted">
            {t(`inbox.blocked_${offer.blocked}`)}
            {offer.after ? ` ${t(`inbox.after_${offer.after}`)}` : ""}
          </p>
        ) : null}
        {state === "failed" && step?.reading ? (
          <p className="error-text small">
            {t(`errors.${step.reading.error.toLowerCase()}`, { defaultValue: t("errors.recognition_failed") })}
          </p>
        ) : null}
        {refusal ? (
          <p className="error-text small">
            {t("inbox.unread")} {t(`errors.${refusal.code.toLowerCase()}`, refusal.params)}
          </p>
        ) : null}
        <ErrorMessage error={make.error} />
      </div>
      {state ? <span className={`badge ${BADGE[state] ?? ""}`}>{t(state === "done" || state === "started" ? `inbox.state_${state}` : `document_reading.state_${state}`)}</span> : null}
      {button()}
      {pick && offer.blocked !== "no_right" ? (
        <div className="upload-picker">
          {picking ? (
            <RecordPicker kinds={offer.searched} busy={working} choose={(target) => void begin(target)} />
          ) : (
            <button type="button" className="link small" onClick={() => setPicking(true)}>
              {t(offer.target ? "inbox.pick_other" : "inbox.pick")}
            </button>
          )}
        </div>
      ) : null}
      {checking ? (
        <Modal wide title={t(`document_reading.task_${checking.task}`)} onClose={() => setChecking(null)}>
          <ReviewForm
            key={checking.id}
            job={checking}
            onRefused={async () => {
              await refresh();
            }}
            onApplied={async () => {
              setChecking(null);
              await refresh();
            }}
          />
        </Modal>
      ) : null}
    </li>
  );
}

/** Another record chosen by hand, by the search of the company. */
function RecordPicker({
  kinds,
  busy,
  choose,
}: {
  kinds: string[];
  busy: boolean;
  choose: (target: { type: string; id: string }) => void;
}) {
  const { t } = useTranslation();
  const company = useCompany();
  const [text, setText] = useState("");
  const [asked, setAsked] = useState("");
  const found = useQuery({
    queryKey: ["search", company.public_id, asked, kinds.join()],
    queryFn: () =>
      api<{ groups: { hits: SearchHit[] }[] }>(
        `/c/${company.public_id}/search?q=${encodeURIComponent(asked)}&kinds=${kinds.join()}`,
      ),
    enabled: asked.length > 0,
    retry: false,
  });
  const hits = (found.data?.groups ?? []).flatMap((g) => g.hits);
  return (
    <form
      role="search"
      onSubmit={(event: FormEvent) => {
        event.preventDefault();
        setAsked(text.trim());
      }}
    >
      <div className="actions" style={{ marginTop: 0 }}>
        <input
          type="search"
          autoFocus
          value={text}
          maxLength={100}
          aria-label={t("inbox.pick")}
          placeholder={t(kinds.includes("vehicle") ? "inbox.pick_vehicle" : "inbox.pick_party")}
          onChange={(e) => setText(e.target.value)}
        />
        <button type="submit" className="secondary" disabled={!text.trim()}>
          {t("search.title")}
        </button>
      </div>
      <ErrorMessage error={found.error as ApiError | null} />
      {found.data && !hits.length ? <p className="small muted">{t("inbox.pick_nothing")}</p> : null}
      <ul className="upload-hits">
        {hits.map((hit) => (
          <li key={hit.id}>
            <button
              type="button"
              className="link"
              disabled={busy}
              onClick={() => choose({ type: TYPE_OF_HIT[hit.kind] ?? hit.kind, id: hit.id })}
            >
              {hitTitle(hit, t)}
            </button>{" "}
            <span className="small muted">{hitDetail(hit, t)}</span>
          </li>
        ))}
      </ul>
    </form>
  );
}
