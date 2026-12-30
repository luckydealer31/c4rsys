import { useTranslation } from "react-i18next";

import type { TyreVisit } from "../../api/types";
import { Board, BoardCard, BoardColumn, secondLine } from "../../components/Board";
import { spell } from "../../components/spell";
import { ErrorMessage, Loading } from "../../components/ui";
import { companyPath, useCan, useCompany } from "../../layout/CompanyShell";
import { clockText } from "../../time";
import { useLocations } from "../settings/LocationsPage";
import { tyreLocations, useTyresNow, zoneOf } from "./hooks";
import { minutesSince, sizeText, totalText, visitFits, worksText } from "./words";

/** The tyre fitting of today in all the locations, on its dashboard (customer's decision of
 * 26.12.2026): it only shows. The vehicles are called and finished in the section, on «Posts and
 * queue», where the fitters work: they need not have the right to the reports. */
export function TyresNow({ q }: { q: string }) {
  const { t, i18n } = useTranslation();
  const company = useCompany();
  const seesOrders = useCan()("order.view");
  const locations = useLocations();
  const query = useTyresNow();
  const now = query.data;
  const several = tyreLocations(locations.data?.locations).length > 1;
  const placeOf = (visit: TyreVisit) => (locations.data?.locations ?? []).find((l) => l.id === visit.location_id);
  const card = (visit: TyreVisit, side: string, marks: [tone: string, text: string][]) => {
    const second = secondLine(visit.vehicle_name, visit.plate, visit.is_internal ? t("orders.internal_order") : visit.client?.name);
    const works = [sizeText(visit), worksText(visit)].filter(Boolean).join(": ") || t("tyres.works_unknown");
    const place = [several ? placeOf(visit)?.name : "", visit.state === "done" ? "" : visit.post_name].filter(Boolean).join(", ");
    const people = [...new Set(visit.jobs.flatMap((job) => job.executors.map((e) => e.name)))].join(", ");
    const total = totalText(visit, t);
    return (
      <BoardCard key={visit.id} to={companyPath(company, `/tyres/visits/${visit.id}`)} name={visit.vehicle_name} side={side}>
        {second ? <span>{second}</span> : null}
        <span className="muted">{works}</span>
        {visit.state === "done" && total ? <span className="muted">{total}</span> : null}
        {place ? <span className="muted">{place}</span> : null}
        {visit.state === "done" && people ? <span className="muted">{people}</span> : null}
        {marks.length ? (
          <span className="board-marks">
            {marks.map(([tone, text]) => (
              <span key={text} className={`badge ${tone}`.trim()}>
                {text}
              </span>
            ))}
          </span>
        ) : null}
      </BoardCard>
    );
  };
  const fits = (visit: TyreVisit) => visitFits(visit, q) || Boolean(q.trim() && placeOf(visit)?.name.toLowerCase().includes(q.trim().toLowerCase()));
  const planned = now?.planned.filter(fits) ?? [];
  const queue = now?.queue.filter(fits) ?? [];
  const working = now?.working.filter(fits) ?? [];
  const done = now?.done.filter(fits) ?? [];
  const waits = (visit: TyreVisit) => (now ? spell(minutesSince(visit.arrived_at, now.now), t) : "");
  return (
    <section aria-labelledby="tyres-now">
      {/* The name is not written (customer's remark of 31.12.2026): the columns say what they
          are; it stays for the reader of the screen. */}
      <h2 id="tyres-now" className="sr-only">
        {t("reports.tyres_now")}
      </h2>
      <ErrorMessage error={query.error} />
      {query.isLoading ? <Loading /> : null}
      {now ? (
        <Board>
          <BoardColumn id="planned" title={t("reports.board_planned_today")} count={now.planned.length} shown={planned.length}>
            {planned.map((visit) =>
              card(
                visit,
                visit.planned_start ? clockText(visit.planned_start, now.now, zoneOf(placeOf(visit), company), i18n.language) : "",
                visit.late ? [["danger", t("reports.board_late", { time: spell(minutesSince(visit.planned_start, now.now), t) })]] : [],
              ),
            )}
          </BoardColumn>
          <BoardColumn id="waiting" title={t("tyres.state_waiting")} count={now.queue.length} shown={queue.length}>
            {queue.map((visit) =>
              card(visit, `№ ${visit.number}`, [
                ...(visit.next ? [["ok", t("tyres.next")] as [string, string]] : []),
                ["", t("reports.board_waits", { time: waits(visit) })],
              ]),
            )}
          </BoardColumn>
          <BoardColumn id="in_progress" title={t("tyres.state_in_progress")} count={now.working.length} shown={working.length}>
            {working.map((visit) =>
              card(visit, `№ ${visit.number}`, [["", t("tyres.in_work", { time: spell(minutesSince(visit.started_at, now.now), t) })]]),
            )}
          </BoardColumn>
          <BoardColumn
            id="done"
            title={t("reports.board_done_today")}
            count={now.done_count}
            shown={done.length}
            rest={{ left: now.done_count - now.done.length, to: companyPath(company, "/tyres?tab=visits") }}
          >
            {done.map((visit) => card(visit, `№ ${visit.number}`, visit.unpaid && seesOrders ? [["warn", t("reports.board_unpaid")]] : []))}
          </BoardColumn>
        </Board>
      ) : null}
    </section>
  );
}
