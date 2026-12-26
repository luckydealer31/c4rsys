import { useTranslation } from "react-i18next";
import { Link } from "react-router";

import type { ServiceOperation } from "../../api/types";
import { useColumns } from "../../components/columns";
import { companyPath, useCompany } from "../../layout/CompanyShell";
import { formatMoment } from "../../time";
import { useLocations } from "../settings/LocationsPage";
import { isOverdue, progressOf } from "./board";
import { FINAL_STATES, zoneOf } from "./hooks";
import type { BoardFacts } from "./OperationBoard";
import { waitsShown } from "./waitRules";

/** The working list of the operations (customer's decision of 26.12.2026): the vehicle with its
 * plate, the client, the reason, the time and the state with what is waited for. A table with
 * headings whose columns are its user's own (customer's decision of 13.12.2026); the post and
 * the order are columns for whoever wants them. */
export function OperationTable({ items, facts, finished }: { items: ServiceOperation[]; facts: BoardFacts; finished: boolean }) {
  const { t, i18n } = useTranslation();
  const company = useCompany();
  const locations = useLocations();
  const cols = useColumns("service_operations");
  const now = new Date();
  return (
    <>
      {cols.button}
      <div className="table-scroll">
        <table ref={cols.ref} className="operation-list">
          <thead>
            <tr>
              <th data-col="number" data-lock="">
                {t("rentals.number_column")}
              </th>
              <th data-col="vehicle">{t("service.vehicle")}</th>
              <th data-col="client">{t("rentals.client")}</th>
              <th data-col="reason">{t("service.col_reason")}</th>
              <th data-col="start">{t(finished ? "service.col_finished" : "service.col_term")}</th>
              <th data-col="state">{t("orders.state")}</th>
              <th data-col="post" data-off="">
                {t("service.post")}
              </th>
              <th data-col="order" data-off="">
                {t("orders.order")}
              </th>
            </tr>
          </thead>
          <tbody>
            {items.map((op) => {
              const zone = zoneOf(locations.data?.locations.find((l) => l.id === op.location_id), company);
              return <OperationRow key={op.id} op={op} facts={facts} now={now} at={(value) => formatMoment(value, zone, i18n.language)} />;
            })}
          </tbody>
        </table>
      </div>
    </>
  );
}

function OperationRow({ op, facts, now, at }: { op: ServiceOperation; facts: BoardFacts; now: Date; at: (value: string) => string }) {
  const { t } = useTranslation();
  const company = useCompany();
  const final = FINAL_STATES.includes(op.state);
  const plate = facts.plateOf(op);
  const { done, total } = progressOf(op);
  const term = final
    ? op.finished_at && at(op.finished_at)
    : op.state === "planned"
      ? op.planned_start && t("service.board_start", { at: at(op.planned_start) })
      : op.planned_end && at(op.planned_end);
  const waits = waitsShown(op);
  return (
    <tr>
      <td>
        <Link to={companyPath(company, `/service/operations/${op.id}`)}>№ {op.number}</Link>
      </td>
      <td>
        {op.vehicle_name}
        {/* The name of a vehicle may be made with its plate (§ 8.1.10): it is not written twice. */}
        {plate && !op.vehicle_name?.includes(plate) ? <div className="muted small">{plate}</div> : null}
      </td>
      <td>{op.is_internal ? t("orders.internal_order") : facts.clientOf(op)}</td>
      <td>
        <span className="board-reason">{op.reason}</span>
        {total || !final ? (
          <span className="muted small">{total ? t("service.board_progress", { done, total }) : t("service.no_jobs")}</span>
        ) : null}
      </td>
      <td>
        {/* On a phone there are no headings: the time says itself what it is. */}
        {term ? <div data-label={op.state === "planned" ? undefined : t(final ? "service.col_finished" : "service.col_term")}>{term}</div> : null}
        {!final && isOverdue(op, now) ? <span className="badge danger">{t("service.board_overdue")}</span> : null}
      </td>
      <td>
        {/* The state is plain, as in the list of the rentals: what is waited for stands out. */}
        <span className="badge">{t(`service.state_${op.state}`)}</span>
        {waits.length || op.new_findings ? (
          <span className="board-marks">
            {waits.map((wait) => (
              <span key={wait.kind} className="badge warn">
                {t(`service.wait_${wait.kind}`)}
              </span>
            ))}
            {op.new_findings ? <span className="badge warn">{t("findings.board", { n: op.new_findings })}</span> : null}
          </span>
        ) : null}
      </td>
      <td>{op.counterparty_name ?? op.post_name}</td>
      <td>
        <Link to={companyPath(company, `/orders/${op.order_id}`)}>{t("service.order_number", { number: op.order_number })}</Link>
      </td>
    </tr>
  );
}
