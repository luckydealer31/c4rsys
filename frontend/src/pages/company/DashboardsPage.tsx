import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Navigate, useSearchParams } from "react-router";

import { companyPath, useCan, useCompany, useMayTasks } from "../../layout/CompanyShell";
import { ProductivityTabs } from "../../layout/CompanyTabs";
import { SubBar } from "../../layout/SubBar";
import { FilterTabs } from "../../components/ui";
import { PersonalDashboards } from "../reports/Personal";
import { ExportButton, ReportView } from "../reports/Report";
import { ServiceNow, useSeesBoard } from "../service/ServiceNow";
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
  // The open dashboard stands in the address: «Back» from a vehicle of the board returns to it.
  const [params, setParams] = useSearchParams();
  const tab = visible.find((key) => key === params.get("tab")) ?? visible[0] ?? "";
  const board = useSeesBoard();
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
      {/* No heading — the tab names the page; the dashboards are tabs of the line under the
          tabs of the section, and what a dashboard is printed or exported by stands at the right
          end of that line (customer's remark of 23.12.2026). */}
      <SubBar
        main={
          visible.length ? (
            <div className="tabs-bar">
              <FilterTabs
                label={t("nav.dashboards")}
                items={visible.map((key) => [key, t(`reports.dashboard_${key}`)] as [string, string])}
                value={tab}
                onChange={(key) => setParams({ tab: key })}
              />
            </div>
          ) : null
        }
      >
      {!visible.length ? <p className="muted">{t("reports.no_rights")}</p> : null}
      <RowSearch q={q}>
      {tab === "overview" ? <ReportView code="overview" title={t("reports.dashboard_overview")} /> : null}
      {tab === "rental" ? <ReportView code="rental" title={t("reports.dashboard_rental")} /> : null}
      {tab === "finance" ? <ReportView code="finance" title={t("reports.dashboard_finance")} /> : null}
      {tab === "service" ? (
        <>
          {/* What is there now — the board of the vehicles, under it the figures of a period
              (customer's decision of 26.12.2026). */}
          {board ? (
            <>
              <ServiceNow q={q} />
              <h2 className="dashboard-part">{t("reports.service_figures")}</h2>
            </>
          ) : null}
          <ReportView code="service" title={t("reports.dashboard_service")} />
        </>
      ) : null}
      {tab === "personal" ? <PersonalDashboards /> : null}
      {tab === "warehouse" ? (
        <>
          <ExportButton code="warehouse" title={t("reports.dashboard_warehouse")} />
          <WarehouseDashboard />
        </>
      ) : null}
      </RowSearch>
      </SubBar>
    </div>
  );
}
