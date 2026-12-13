import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Navigate } from "react-router";

import { companyPath, useCan, useCompany, useMayTasks } from "../../layout/CompanyShell";
import { ProductivityTabs } from "../../layout/CompanyTabs";
import { PersonalDashboards } from "../reports/Personal";
import { ExportButton, ReportView } from "../reports/Report";
import { WarehouseDashboard } from "../warehouse/Dashboard";
import { SectionSearch } from "../search/SearchPage";
import { RowSearch } from "../../components/RowSearch";

/** Starter dashboards (§ 21.2.6): the company overview, the warehouse; the others come with the
 * parts of the reports block. Each shows only the data the employee may see (§ 21.1.1). */
export function DashboardsPage() {
  const { t } = useTranslation();
  const can = useCan();
  const tabs = [
    ["overview", can("reports.view")],
    ["rental", can("reports.view")],
    ["finance", can("reports.view")],
    ["service", can("reports.view")],
    ["personal", can("reports.view")],
    ["warehouse", can("warehouse.view")],
  ] as const;
  const visible = tabs.filter(([, shown]) => shown).map(([key]) => key);
  const [tab, setTab] = useState<string>(visible[0] ?? "");
  const company = useCompany();
  // The search of the section (customer's decision of 13.12.2026): by what a row shows.
  const [q, setQ] = useState("");
  const tasks = useMayTasks();
  // Without a dashboard to see, «Home» opens the tasks at once (decision of 14.11.2026).
  if (visible.length === 0 && tasks) return <Navigate to={companyPath(company, "/tasks")} replace />;
  return (
    <div className="page full">
      <ProductivityTabs
        current="dashboards"
        end={
          <div className="section-end">
            <SectionSearch compact value={q} onSearch={setQ} />
          </div>
        }
      />
      <h1>{t("nav.dashboards")}</h1>
      <div className="actions no-print" style={{ marginTop: 0, marginBottom: 12 }}>
        {visible.map((key) => (
          <button key={key} type="button" className={key === tab ? "" : "secondary"} onClick={() => setTab(key)}>
            {t(`reports.dashboard_${key}`)}
          </button>
        ))}
      </div>
      {!visible.length ? <p className="muted">{t("reports.no_rights")}</p> : null}
      <RowSearch q={q}>
      {tab === "overview" ? <ReportView code="overview" title={t("reports.dashboard_overview")} /> : null}
      {tab === "rental" ? <ReportView code="rental" title={t("reports.dashboard_rental")} /> : null}
      {tab === "finance" ? <ReportView code="finance" title={t("reports.dashboard_finance")} /> : null}
      {tab === "service" ? <ReportView code="service" title={t("reports.dashboard_service")} /> : null}
      {tab === "personal" ? <PersonalDashboards /> : null}
      {tab === "warehouse" ? (
        <>
          <ExportButton code="warehouse" title={t("reports.dashboard_warehouse")} />
          <WarehouseDashboard />
        </>
      ) : null}
      </RowSearch>
    </div>
  );
}
