import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useSearchParams } from "react-router";
import { CompanyTimeZoneCard, ProfileHistoryCard } from "./CompanyProfilePage";

import { contextAvailable } from "../../contexts";
import { companyPath, useCan, useCompany } from "../../layout/CompanyShell";
import { SectionSearch } from "../search/SearchPage";
import { SubBar } from "../../layout/SubBar";

// The rights that open the employee cards and the structure (the server checks the same).
export const EMPLOYEE_VIEW = [
  "employee.invite",
  "employee.rights.manage",
  "employee.access.block",
  "employee.access.restore",
  "employee.access.terminate",
  "employee.card.edit",
  "employee.positions.manage",
  "org.manage",
  "employee.sets.manage",
];

type Row = readonly [key: string, path: string, visible: boolean];

/** Settings of the company — one place, opened from the menu on the left, in tabs (customer's
 * decision of 04.12.2026): there is no tab «Settings» in «Company» any more. The tab «Company»
 * holds the history of its profile; the data
 * themselves are changed by the card of the company. Employees are a tab of «Contacts»,
 * locations are in «Company», tariffs are in «Rental» (decisions of 24.10.2026). */
export function SettingsPage() {
  const { t } = useTranslation();
  const company = useCompany();
  const can = useCan();
  const [params, setParams] = useSearchParams();
  const owner = company.employment?.is_owner;
  const top = company.employment?.is_top_authority;
  const full = Boolean(company.employment?.has_full_rights);
  const profile = can("company.settings");
  const groups: { key: string; shown: boolean; rows: Row[] }[] = [
    {
      key: "company",
      shown: profile || Boolean(top) || full,
      rows: [
        ["setup", "/setup", profile],
        // § 3.3.4: owners see the owners; § 3.4.1: shares held in other companies for full
        // rights; § 3.6.1: deactivation for the right or the owners.
        ["owners", "/settings/owners", Boolean(owner || top)],
        ["holdings", "/settings/holdings", full],
        ["state", "/settings/state", Boolean(owner || can("company.deactivate"))],
      ],
    },
    {
      key: "staff",
      shown: false,
      rows: [
        // § 5.2, § 5.1.5: the organisation structure and the positions handbook.
        ["org", "/settings/org", EMPLOYEE_VIEW.some(can)],
        ["positions", "/settings/positions", EMPLOYEE_VIEW.some(can)],
        // § 23.1.5, § 23.3.9: system and own permission sets (block 14).
        ["permission_sets", "/settings/permission-sets", EMPLOYEE_VIEW.some(can)],
      ],
    },
    {
      key: "rental",
      shown: false,
      rows: [
        // § 23.3.7: the policies of the sections have rights of their own (block 14).
        ["rental", "/settings/rental", can("rental.policy.manage")],
        ["discounts", "/settings/discounts", can("order.policy.manage")],
        // § 10.3.1, § 10.3.5: templates and policy of inspections (§ 23.3.7).
        ["inspection_templates", "/settings/inspection-templates", can("inspection.policy.manage") || can("inspection.conduct")],
        ["inspection_policy", "/settings/inspection-policy", can("inspection.policy.manage") || can("inspection.conduct")],
      ],
    },
    {
      // The garage exists with a rental or a service (decision of 24.10.2026); its settings do
      // not depend on «Service» (customer's decision of 26.12.2026).
      key: "garage",
      shown: false,
      rows: [
        [
          "maintenance_groups",
          "/settings/maintenance-groups",
          can("vehicle.maintenance.rules") && (["rental", "service"] as const).some((type) => contextAvailable(type) && company.context_types.includes(type)),
        ],
      ],
    },
    {
      key: "notifications",
      shown: false,
      rows: [["notifications", "/settings/notifications", can("notifications.policy.manage")]],
    },
    {
      key: "data",
      shown: false,
      rows: [
        ["export", "/settings/export", can("data.export")],
        // § 24.3.2: the journal of privileged sessions of the c4rsys staff.
        ["staff_access", "/settings/staff-access", can("company.security")],
      ],
    },
  ];
  const tabs = groups.filter((g) => g.shown || g.rows.some(([, , visible]) => visible));
  const current = tabs.find((g) => g.key === params.get("tab")) ?? tabs[0];
  // The search of the section, in the line of its tabs (customer's decision of 13.12.2026). What
  // it looks through is the agent's choice: the names and the hints of the settings of every tab.
  const [q, setQ] = useState("");
  const needle = q.trim().toLowerCase();
  const found = tabs
    .flatMap((g) => g.rows)
    .filter(
      ([key, , visible]) =>
        visible && [t(`settings.${key}`), t(`settings.${key}_hint`)].some((text) => text.toLowerCase().includes(needle)),
    );
  return (
    <div className="page full">
      <h1 className="sr-only">{t("nav.settings")}</h1>
      <div className="tabs-bar">
      <div className="tabs left" role="tablist" aria-label={t("nav.settings")}>
        {tabs.map((g) => (
          <button
            key={g.key}
            type="button"
            role="tab"
            aria-selected={g.key === current?.key}
            className={g.key === current?.key ? "active" : ""}
            onClick={() => setParams({ tab: g.key }, { replace: true })}
          >
            {t(`settings.tab_${g.key}`)}
          </button>
        ))}
      </div>
        <div className="tabs-end">
          <div className="section-end">
            <SectionSearch compact value={q} onSearch={setQ} />
          </div>
        </div>
      </div>
      {/* The line under the tabs, empty until the tabs get tabs of their own: one look in every
          section (customer's decision of 23.12.2026). */}
      <SubBar />
      {needle && found.length === 0 ? <p className="muted">{t("rentals.none_found")}</p> : null}
      {!needle && current?.key === "company" ? (
        // What is public and how others see the company are set in the card of the company,
        // beside its fields (customer's decision of 31.12.2026).
        profile ? (
          <>
            {/* The time zone is a setting, not a fact of the card of the company (customer's
                decision of 01.01.2027). */}
            <CompanyTimeZoneCard key={company.version} />
            <ProfileHistoryCard />
          </>
        ) : null
      ) : null}
      {(needle ? found : (current?.rows ?? []))
        .filter(([, , visible]) => visible)
        .map(([key, path]) => (
          <Link key={key} className="list-link" to={companyPath(company, path)}>
            <strong>{t(`settings.${key}`)}</strong>
            <div className="muted small">{t(`settings.${key}_hint`)}</div>
          </Link>
        ))}
    </div>
  );
}
