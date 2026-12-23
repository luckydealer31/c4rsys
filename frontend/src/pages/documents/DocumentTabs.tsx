/** «Documents» and «Templates» are tabs of one line under the tabs of the company (customer's
 * decision of 24.12.2026); what belongs to the open one — its filters and buttons, or its own
 * tabs — stands in the line under it. */
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router";

import { companyPath, useCompany } from "../../layout/CompanyShell";
import { CompanyTabs } from "../../layout/CompanyTabs";
import { SectionTabs } from "../../layout/SectionTabs";

const PATHS = { documents: "/documents", templates: "/documents/templates" } as const;

export function DocumentTabs({ current, end }: { current: keyof typeof PATHS; end?: ReactNode }) {
  const { t } = useTranslation();
  const company = useCompany();
  const navigate = useNavigate();
  return (
    <>
      <CompanyTabs current="documents" end={end} />
      <SectionTabs
        second
        sub
        section="documents"
        label={t("nav.documents")}
        current={current}
        tabs={[
          { key: "documents", text: t("nav.documents") },
          { key: "templates", text: t("documents.templates") },
        ]}
        onSelect={(key) => navigate(companyPath(company, PATHS[key]))}
      />
    </>
  );
}
