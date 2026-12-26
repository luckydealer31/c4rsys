import { useTranslation } from "react-i18next";
import { Link, useSearchParams } from "react-router";

import type { TyreVisit } from "../../api/types";
import { Card, ErrorMessage, FilterTabs, Loading } from "../../components/ui";
import { companyPath, useCompany } from "../../layout/CompanyShell";
import { InSubBar } from "../../layout/SubBar";
import { formatMoment } from "../../time";
import { useTyreVisits } from "./hooks";
import { sizeText, totalText, visitFits, worksText } from "./words";

const SHOWN = ["finished", "planned", "current"] as const;
type Shown = (typeof SHOWN)[number];

/** The journal of the visits: the finished ones, all the appointments, those that are here. */
export function VisitList({ locationId, zone, q }: { locationId: string; zone: string; q: string }) {
  const { t, i18n } = useTranslation();
  const company = useCompany();
  const [params, setParams] = useSearchParams();
  const shown = SHOWN.find((key) => key === params.get("show")) ?? "finished";
  const query = useTyreVisits(`show=${shown}&location_id=${locationId}`);
  const all = query.data?.visits ?? [];
  const found = all.filter((visit) => visitFits(visit, q));
  const when = (visit: TyreVisit) =>
    formatMoment(shown === "planned" ? visit.planned_start : shown === "current" ? visit.arrived_at : (visit.finished_at ?? visit.arrived_at ?? visit.created_at), zone, i18n.language);
  return (
    <>
      <InSubBar>
        <div className="tabs-bar">
          <FilterTabs
            label={t("tyres.tab_visits")}
            items={SHOWN.map((key): [Shown, string] => [key, t(`tyres.show_${key}`)])}
            value={shown}
            onChange={(key) => {
              const next = new URLSearchParams(params);
              if (key === "finished") next.delete("show");
              else next.set("show", key);
              setParams(next);
            }}
          />
        </div>
      </InSubBar>
      <Card>
        {query.isLoading ? <Loading /> : null}
        <ErrorMessage error={query.error as never} />
        {query.data && all.length === 0 ? <p className="muted">{t("tyres.no_visits_yet")}</p> : null}
        {all.length > 0 && found.length === 0 ? <p className="muted">{t("rentals.none_found")}</p> : null}
        {found.length ? (
          <table className="operation-list tyre-visits">
            <thead>
              <tr>
                <th>№</th>
                <th>{t("tyres.vehicle")}</th>
                <th>{t("rentals.client")}</th>
                <th>{t("tyres.works")}</th>
                <th>{t(`tyres.when_${shown}`)}</th>
                <th>{t("tyres.executors")}</th>
                <th>{t("tyres.total")}</th>
              </tr>
            </thead>
            <tbody>
              {found.map((visit) => (
                <tr key={visit.id}>
                  <td>
                    <Link to={companyPath(company, `/tyres/visits/${visit.id}`)}>{visit.number}</Link>
                  </td>
                  <td>
                    {visit.vehicle_name}
                    {visit.state === "cancelled" ? <span className="badge"> {t("tyres.state_cancelled")}</span> : null}
                  </td>
                  <td>{visit.is_internal ? t("orders.internal") : visit.client?.name}</td>
                  <td>
                    {worksText(visit)}
                    {sizeText(visit) ? <div className="muted small">{sizeText(visit)}</div> : null}
                  </td>
                  <td>{when(visit)}</td>
                  <td>{[...new Set(visit.jobs.flatMap((job) => job.executors.map((e) => e.name)))].join(", ")}</td>
                  <td>{totalText(visit, t)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : null}
      </Card>
    </>
  );
}
