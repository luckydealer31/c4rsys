import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";

import type { ApiError } from "../api/client";
import { useApi } from "../api/queries";
import { Card, ErrorMessage, Field, Loading } from "../components/ui";

type Report = {
  month: string;
  configured: boolean;
  company_limit: number | null;
  budget_usd: string | null;
  cost_usd: string;
  companies: {
    public_id: string;
    name: string;
    read: number;
    kept: number;
    failed: number;
    unpriced: number;
    cost_usd: string;
  }[];
};

/** The last twelve months, as the server counts them: in UTC. */
function lastMonths(): string[] {
  const now = new Date();
  return Array.from({ length: 12 }, (_, back) =>
    new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - back, 1)).toISOString().slice(0, 7),
  );
}

/** ТЗ § 25.9: what the reading of documents cost, by companies. */
export function RecognitionPage() {
  const { t, i18n } = useTranslation();
  const [months] = useState(lastMonths);
  const [month, setMonth] = useState(months[0] ?? "");
  const report = useApi<Report>(["staff", "recognition", month], `/staff/recognition?month=${month}`);
  const named = new Intl.DateTimeFormat(i18n.language, { month: "long", year: "numeric", timeZone: "UTC" });
  const money = (value: string) => Number(value).toFixed(4);
  const data = report.data;
  const unpriced = data?.companies.reduce((sum, c) => sum + c.unpriced, 0) ?? 0;
  return (
    <div className="page">
      <h1>{t("staff.nav_recognition")}</h1>
      <Field label={t("staff.recognition_month")}>
        <select value={month} onChange={(e) => setMonth(e.target.value)}>
          {months.map((m) => (
            <option key={m} value={m}>
              {named.format(new Date(`${m}-01T00:00:00Z`))}
            </option>
          ))}
        </select>
      </Field>
      {report.isLoading ? <Loading /> : null}
      <ErrorMessage error={report.error as ApiError | null} />
      {data ? (
        <Card title={t("staff.recognition_total", { cost: money(data.cost_usd) })}>
          {data.configured ? null : <p className="alert warn">{t("staff.recognition_off")}</p>}
          <p className="muted small">
            {data.budget_usd
              ? t("staff.recognition_budget", { value: data.budget_usd })
              : t("staff.recognition_budget_none")}
            {" · "}
            {data.company_limit
              ? t("staff.recognition_limit", { value: data.company_limit })
              : t("staff.recognition_limit_none")}
          </p>
          {unpriced ? <p className="alert warn">{t("staff.recognition_unpriced", { n: unpriced })}</p> : null}
          {data.companies.length === 0 ? (
            <p className="muted">{t("staff.recognition_empty")}</p>
          ) : (
            <div className="table-scroll">
              <table>
                <thead>
                  <tr>
                    <th>{t("staff.recognition_company")}</th>
                    <th>{t("staff.recognition_read")}</th>
                    <th>{t("staff.recognition_kept")}</th>
                    <th>{t("staff.recognition_failed")}</th>
                    <th>{t("staff.recognition_cost")}</th>
                  </tr>
                </thead>
                <tbody>
                  {data.companies.map((c, index) => (
                    <tr key={c.public_id || index}>
                      <td>{c.public_id ? <Link to={`/companies/${c.public_id}`}>{c.name}</Link> : "—"}</td>
                      <td>{c.read}</td>
                      <td>{c.kept}</td>
                      <td>{c.failed}</td>
                      <td>{money(c.cost_usd)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      ) : null}
    </div>
  );
}
