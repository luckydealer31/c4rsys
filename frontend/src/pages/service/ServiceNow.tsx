import { useTranslation } from "react-i18next";

import { ApiError } from "../../api/client";
import { ErrorMessage, Loading } from "../../components/ui";
import { useCan, useCompany } from "../../layout/CompanyShell";
import { useServiceOperations } from "./hooks";
import { OperationBoard, useBoardFacts } from "./OperationBoard";
import { useOperationSearch } from "./operationSearch";

/** The board says nothing to a company without the service or to an employee who may not see it. */
export function useSeesBoard(): boolean {
  const company = useCompany();
  const can = useCan();
  return company.context_types.includes("service") && can("service.view");
}

/** What is in the service now: the board of the vehicles on the dashboard «Service», over its
 * figures (customer's decision of 26.12.2026; before that it stood in the section «Service»).
 * It is of this moment, so the period and the filters of the figures do not touch it. */
export function ServiceNow({ q }: { q: string }) {
  const { t } = useTranslation();
  const operations = useServiceOperations("board=1");
  const facts = useBoardFacts(true);
  const fits = useOperationSearch(q, facts);
  return (
    <section aria-labelledby="service-now">
      <h2 id="service-now" className="dashboard-part">
        {t("reports.service_now")}
      </h2>
      <ErrorMessage error={operations.error instanceof ApiError ? operations.error : null} />
      {operations.isLoading ? <Loading /> : null}
      {operations.data ? <OperationBoard items={operations.data.operations.filter(fits)} facts={facts} /> : null}
    </section>
  );
}
