import { useState } from "react";
import { useTranslation } from "react-i18next";

import { ApiError, checkByAnybody } from "../../api/client";
import type { PublicCheck } from "../../api/types";
import { Card, ErrorMessage, Field } from "../../components/ui";
import { deviceTimeZone, formatMoment } from "../../time";

const TONES: Record<PublicCheck["result"], string> = { same: "ok", original: "ok", changed: "danger", foreign: "warn", not_sealed: "warn" };

/** The public check of a signed file: anybody, without an account (decision П-9 of 24.12.2026). */
export function CheckPage() {
  const { t, i18n } = useTranslation();
  const [check, setCheck] = useState<PublicCheck | null>(null);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);

  async function look(file: File | undefined) {
    setCheck(null);
    setError(null);
    if (!file) return;
    setChecking(true);
    try {
      setCheck(await checkByAnybody(file));
    } catch (caught) {
      setError(caught instanceof ApiError ? caught : new ApiError(0, null));
    } finally {
      setChecking(false);
    }
  }

  const found = check?.document;
  return (
    <div className="narrow">
      <h1>{t("documents.check_title")}</h1>
      <Card>
        <Field label={t("documents.check_file")} hint={t("documents.check_hint")}>
          <input
            type="file"
            accept=".pdf,.docx,.xlsx,image/jpeg,image/png,image/webp"
            disabled={checking}
            onChange={(e) => void look(e.target.files?.[0])}
          />
        </Field>
        <div role="status">
          {checking ? <p className="muted">{t("documents.check_checking")}</p> : null}
          {check ? (
            <div className={`check-result ${TONES[check.result]}`}>
              <div>{t(`documents.check_${check.result}`)}</div>
              {found ? (
                <div>
                  {t("documents.check_same_details", {
                    company: found.company,
                    number: found.number,
                    version: found.version,
                    when: formatMoment(found.made_at, deviceTimeZone(), i18n.language),
                  })}
                </div>
              ) : null}
            </div>
          ) : null}
        </div>
        <ErrorMessage error={error} />
      </Card>
    </div>
  );
}
