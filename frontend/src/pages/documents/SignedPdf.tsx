import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useParams } from "react-router";

import { ApiError, checkSigned } from "../../api/client";
import { useApi } from "../../api/queries";
import type { CompanyDocument, DocumentSigner, DocumentSigning, SignedPdfCheck, SignedPdfLink } from "../../api/types";
import { useCommand } from "../../api/useCommand";
import { Card, ErrorMessage, Field, Loading } from "../../components/ui";
import { useCan, useCompany } from "../../layout/CompanyShell";
import { deviceTimeZone, formatMoment } from "../../time";

/** The sealed PDF of the last signed version, and the check of a file someone sent (decisions
 * П-1, П-2 of 24.12.2026). Shown once a version is signed by everyone. */
export function SignedPdfCard({ d, onDone }: { d: CompanyDocument; onDone: () => Promise<void> }) {
  const { t } = useTranslation();
  const company = useCompany();
  const can = useCan();
  const retry = useCommand<Record<string, unknown>, unknown>(`/c/${company.public_id}/documents/${d.id}/signed-pdf`);
  const [check, setCheck] = useState<SignedPdfCheck | null>(null);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const version = (d.versions ?? []).find((v) => v.signed_pdf);
  const pdf = version?.signed_pdf;
  if (!version || !pdf) return null;

  async function look(file: File | undefined) {
    setCheck(null);
    setError(null);
    if (!file) return;
    setChecking(true);
    try {
      setCheck(await checkSigned(company.public_id, file));
    } catch (caught) {
      setError(caught instanceof ApiError ? caught : new ApiError(0, null));
    } finally {
      setChecking(false);
    }
  }

  return (
    <Card title={t("documents.signed_pdf")}>
      <p className="small">
        {t("documents.version", { number: version.number })} · {t(`documents.signed_pdf_${pdf.state}`)}
      </p>
      <div className="actions">
        {pdf.file_id ? (
          <a className="button" href={`/api/files/${pdf.file_id}`} download={`${d.number}-v${version.number}-signed.pdf`}>
            {t("documents.signed_pdf_download")}
          </a>
        ) : null}
        {pdf.state === "failed" && d.state === "active" && can("documents.upload") ? (
          <button
            type="button"
            className="secondary"
            disabled={retry.pending}
            onClick={() => void retry.run({ expected_version: d.version, version_number: version.number }).then((r) => (r ? onDone() : undefined))}
          >
            {t("documents.signed_pdf_retry")}
          </button>
        ) : null}
      </div>
      <ErrorMessage error={retry.error} />
      {pdf.file_id ? <SentTo d={d} version={version.number} onDone={onDone} /> : null}
      {pdf.file_id ? (
        <div style={{ marginTop: 16 }}>
          <Field label={t("documents.signed_pdf_check")} hint={t("documents.signed_pdf_check_hint")}>
            <input type="file" accept="application/pdf,.pdf" disabled={checking} onChange={(e) => void look(e.target.files?.[0])} />
          </Field>
          {check ? <CheckResult check={check} documentId={d.id} /> : null}
          <ErrorMessage error={error} />
        </div>
      ) : null}
    </Card>
  );
}

function CheckResult({ check, documentId }: { check: SignedPdfCheck; documentId: string }) {
  const { t } = useTranslation();
  const found = check.document;
  const own = check.result === "same" && found?.id === documentId;
  const key = check.result !== "same" || own ? check.result : found ? "same_other" : "same_hidden";
  const tone = own ? "ok" : check.result === "changed" ? "danger" : "warn";
  return (
    <p role="status" className={`check-result ${tone}`}>
      {t(`documents.signed_pdf_${key}`, { number: found?.number, title: found?.title, version: found?.version })}
    </p>
  );
}

/** Whom the signed file was sent to (decisions П-3, П-4 of 24.12.2026): the client who signed by a
 * code gets the letter by itself, to the others the company sends the link. */
function SentTo({ d, version, onDone }: { d: CompanyDocument; version: number; onDone: () => Promise<void> }) {
  const { t } = useTranslation();
  const company = useCompany();
  const query = useApi<{ signing: DocumentSigning }>(["document", company.public_id, d.id, "signing"], `/c/${company.public_id}/documents/${d.id}/signing`);
  const others = (query.data?.signing.signers ?? []).filter((x) => x.version_number === version && x.role !== "company");
  if (others.length === 0) return null;
  return (
    <div style={{ marginTop: 16 }}>
      <strong>{t("documents.pdf_link_title")}</strong>
      {others.map((x) => (
        <SentRow key={x.id} d={d} signer={x} onDone={onDone} />
      ))}
    </div>
  );
}

function SentRow({ d, signer, onDone }: { d: CompanyDocument; signer: DocumentSigner; onDone: () => Promise<void> }) {
  const { t, i18n } = useTranslation();
  const company = useCompany();
  const can = useCan();
  const zone = company.timezone || deviceTimeZone();
  const base = `/c/${company.public_id}/documents/${d.id}/signers/${signer.id}/pdf-link`;
  const send = useCommand<Record<string, unknown>, unknown>(base);
  const revoke = useCommand<Record<string, unknown>, unknown>(`${base}/revoke`);
  const link = signer.pdf_link;
  const [email, setEmail] = useState(link?.email ?? "");
  const address = signer.pdf_emails.includes(email) ? email : (signer.pdf_emails[0] ?? "");
  const until = link ? formatMoment(link.expires_at, zone, i18n.language) : "";
  const state = !link ? "none" : link.expired ? "expired" : link.mailed_at ? "sent" : "not_mailed";
  const busy = send.pending || revoke.pending;
  return (
    <div style={{ marginTop: 8 }}>
      <p className="small">
        {t(`documents.signer_${signer.role}`)}: {signer.name} · {t(`documents.pdf_link_${state}`, { email: link?.email, until })}
      </p>
      {can("documents.upload") ? (
        signer.pdf_emails.length ? (
          <div className="row">
            <Field label={t("documents.link_email")}>
              <select value={address} disabled={busy} onChange={(e) => setEmail(e.target.value)}>
                {signer.pdf_emails.map((x) => (
                  <option key={x} value={x}>
                    {x}
                  </option>
                ))}
              </select>
            </Field>
            <div className="actions">
              <button type="button" className="secondary" disabled={busy} onClick={() => void send.run({ email: address }).then((r) => (r ? onDone() : undefined))}>
                {t(link ? "documents.send_link_again" : "documents.send_link")}
              </button>
              {link && !link.expired ? (
                <button type="button" className="secondary" disabled={busy} onClick={() => void revoke.run({}).then((r) => (r ? onDone() : undefined))}>
                  {t("documents.revoke_link")}
                </button>
              ) : null}
            </div>
          </div>
        ) : (
          <p className="small muted">{t("documents.no_email_in_card")}</p>
        )
      ) : null}
      <ErrorMessage error={send.error ?? revoke.error} />
    </div>
  );
}

/** The page of the link from the letter: only this file (decision П-4 of 24.12.2026). */
export function SignedByLinkPage() {
  const { t, i18n } = useTranslation();
  const { token = "" } = useParams();
  const query = useApi<{ link: SignedPdfLink }>(["signed-link", token], `/signed/${token}`);
  const link = query.data?.link;
  return (
    <div className="narrow">
      {query.isLoading ? <Loading /> : null}
      {!link && !query.isLoading ? <ErrorMessage error={query.error instanceof ApiError ? query.error : null} /> : null}
      {link ? (
        <>
          <h1>{link.title}</h1>
          <p className="small muted">
            {link.company} · {t("documents.number", { number: link.number })} · {t("documents.version", { number: link.version_number })}
          </p>
          <Card>
            <p>{t("documents.pdf_link_page")}</p>
            <div className="actions">
              <a className="button" href={`/api/signed/${token}/file`} download={`${link.number}-v${link.version_number}-signed.pdf`}>
                {t("documents.signed_pdf_download")}
              </a>
            </div>
            <p className="small muted">{t("documents.pdf_link_until", { until: formatMoment(link.expires_at, link.timezone || deviceTimeZone(), i18n.language) })}</p>
          </Card>
        </>
      ) : null}
    </div>
  );
}
