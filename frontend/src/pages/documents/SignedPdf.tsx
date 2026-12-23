import { useState } from "react";
import { useTranslation } from "react-i18next";

import { ApiError, checkSigned } from "../../api/client";
import type { CompanyDocument, SignedPdfCheck } from "../../api/types";
import { useCommand } from "../../api/useCommand";
import { Card, ErrorMessage, Field } from "../../components/ui";
import { useCan, useCompany } from "../../layout/CompanyShell";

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
