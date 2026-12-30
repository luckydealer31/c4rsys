import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Navigate, useSearchParams } from "react-router";

import { companyPath, hasContext, useCan, useCompany, useMayTasks } from "../../layout/CompanyShell";
import { ProductivityTabs } from "../../layout/CompanyTabs";
import { SubBar } from "../../layout/SubBar";
import { PersonalDashboards } from "../reports/Personal";
import { ExportButton, ReportView } from "../reports/Report";
import { RentalNow } from "../rentals/RentalNow";
import { ServiceNow } from "../service/ServiceNow";
import { TyresNow } from "../tyres/TyresNow";
import { WarehouseDashboard } from "../warehouse/Dashboard";
import { SectionSearch } from "../search/SearchPage";
import { RowSearch } from "../../components/RowSearch";
import { SubTabs } from "../../layout/SectionTabs";

/** The dashboards of the applications: one look for each — what is there now over the figures of
 * a period (customer's decision of 26.12.2026). */
const NOW = {
  rental: ["rental.view", RentalNow],
  service: ["service.view", ServiceNow],
  tyres: ["tyres.view", TyresNow],
} as const;

/** Starter dashboards (§ 21.2.6). An application has a dashboard of its own while it is on: one
 * that is off has none (customer's decision of 26.12.2026). Each shows only the data the
 * employee may see (§ 21.1.1). */
export function DashboardsPage() {
  const { t } = useTranslation();
  const can = useCan();
  const company = useCompany();
  const reports = can("reports.view");
  const tabs = [
    ["overview", reports],
    ["rental", reports && hasContext(company, "rental")],
    ["service", reports && hasContext(company, "service")],
    ["tyres", reports && hasContext(company, "tyres")],
    ["warehouse", can("warehouse.view") && hasContext(company, "warehouse")],
    ["finance", reports],
    ["personal", reports],
  ] as const;
  const visible = tabs.filter(([, shown]) => shown).map(([key]) => key);
  // The open dashboard stands in the address: «Back» from a vehicle of the board returns to it.
  const [params, setParams] = useSearchParams();
  const tab = visible.find((key) => key === params.get("tab")) ?? visible[0] ?? "";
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
              <SubTabs
                section="dashboards"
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
      {tab === "finance" ? <ReportView code="finance" title={t("reports.dashboard_finance")} /> : null}
      {tab === "rental" || tab === "service" || tab === "tyres" ? <ApplicationDashboard key={tab} code={tab} q={q} /> : null}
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

/** The days and the choices, what is there now — the board of the vehicles — and under it the
 * figures of the chosen days. */
function ApplicationDashboard({ code, q }: { code: keyof typeof NOW; q: string }) {
  const { t } = useTranslation();
  const [right, Now] = NOW[code];
  const board = useCan()(right);
  return (
    // The board of what is there now stands first; under it — the figures of a period with their
    // days and choices (customer's decision of 31.12.2026).
    <ReportView
      code={code}
      title={t(`reports.dashboard_${code}`)}
      before={
        board ? (
          <>
            <Now q={q} />
            <h2 className="dashboard-part">{t("reports.service_figures")}</h2>
          </>
        ) : null
      }
    />
  );
}
