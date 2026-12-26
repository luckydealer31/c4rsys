import { useTranslation } from "react-i18next";
import { Link } from "react-router";

import type { RentalSummary, ServiceOperation } from "../../api/types";
import { companyPath, useCan, useCompany } from "../../layout/CompanyShell";
import { formatMoment } from "../../time";
import { useClientNames } from "../clients/useClientNames";
import { useLocations } from "../settings/LocationsPage";
import { useRentals, useVehicles } from "../vehicles/VehiclesPage";
import { boardColumns, daysIn, executorsOf, isOverdue, progressOf, worksSum } from "./board";
import { serviceLocations, zoneOf } from "./hooks";
import { WaitLines } from "./Waits";
import { waitsShown } from "./waitRules";

/** What a card of the board and a record of the schedule of the posts say from other lists. */
export type BoardFacts = {
  plateOf: (op: Pick<ServiceOperation, "vehicle_card_id">) => string;
  clientOf: (op: Pick<ServiceOperation, "client_id">) => string;
  bookingOf: (op: Pick<ServiceOperation, "vehicle_card_id">) => string | null;
};

/** What a card of the board says besides the operation itself: the plate, the client and the
 * nearest booking of the vehicle — each only for whoever has the right to its list. Nothing is
 * loaded while it is not shown; the bookings — only for what shows them. */
export function useBoardFacts(shown: boolean, bookings = true): BoardFacts {
  const can = useCan();
  const company = useCompany();
  const vehicles = useVehicles(shown && can("vehicle.view"));
  const clients = useClientNames(shown);
  const rentals = useRentals(shown && bookings && company.context_types.includes("rental") && can("rental.view"));
  const plates = new Map((vehicles.data?.vehicles ?? []).map((v) => [v.id, v.characteristics.plate]));
  const next = new Map<string, RentalSummary>();
  for (const rental of rentals.data?.rentals ?? []) {
    if (rental.state !== "booked" || !rental.booking) continue;
    const known = next.get(rental.vehicle_card_id)?.booking?.planned_start;
    if (!known || rental.booking.planned_start < known) next.set(rental.vehicle_card_id, rental);
  }
  return {
    plateOf: (op) => plates.get(op.vehicle_card_id) ?? "",
    clientOf: (op) => (op.client_id ? (clients.get(op.client_id) ?? "") : ""),
    bookingOf: (op) => next.get(op.vehicle_card_id)?.booking?.planned_start ?? null,
  };
}

/** The board of the service (customer's decision of 23.12.2026): the vehicles by the state of
 * their operation. The columns are the states of § 16.4.8, not new ones; a card opens the
 * operation, where its state is changed — a change asks for its own data (the time, the mileage),
 * so a card is not dragged from column to column. */
export function OperationBoard({
  items,
  facts,
}: {
  items: ServiceOperation[];
  facts: BoardFacts;
}) {
  const { t } = useTranslation();
  const now = new Date();
  return (
    <div className="service-board">
      {boardColumns(items).map(({ state, operations }) => (
        <section key={state} className="board-column" data-state={state} aria-labelledby={`board-${state}`}>
          <h3 id={`board-${state}`}>
            <span>{t(`service.state_${state}`)}</span> <span className="muted">{operations.length}</span>
          </h3>
          {operations.map((op) => (
            <BoardCard key={op.id} op={op} now={now} facts={facts} />
          ))}
          {operations.length === 0 ? <p className="muted small">{t("service.board_empty")}</p> : null}
        </section>
      ))}
    </div>
  );
}

function BoardCard({ op, now, facts }: { op: ServiceOperation; now: Date; facts: BoardFacts }) {
  const { t, i18n } = useTranslation();
  const company = useCompany();
  const locations = useLocations();
  const location = locations.data?.locations.find((l) => l.id === op.location_id);
  const several = serviceLocations(locations.data?.locations).length > 1;
  const when = (value: string) => formatMoment(value, zoneOf(location, company), i18n.language);
  const plate = facts.plateOf(op);
  const whose = op.is_internal ? t("orders.internal_order") : facts.clientOf(op);
  const { done, total } = progressOf(op);
  const people = executorsOf(op);
  const sum = worksSum(op);
  const days = daysIn(op, now);
  const booking = facts.bookingOf(op);
  const waits = waitsShown(op);
  // The name of a vehicle may be made with its plate (§ 8.1.10): it is not written twice.
  const second = [plate && !op.vehicle_name?.includes(plate) ? plate : "", whose].filter(Boolean);
  const place = [op.counterparty_name ?? (several ? location?.name : ""), op.post_name].filter(Boolean);
  const moment =
    op.state === "planned"
      ? op.planned_start && t("service.board_start", { at: when(op.planned_start) })
      : op.state !== "works_done" && op.planned_end && t("service.board_due", { at: when(op.planned_end) });
  return (
    <Link className="board-card" to={companyPath(company, `/service/operations/${op.id}`)}>
      <span className="board-card-head">
        <strong>{op.vehicle_name ?? "—"}</strong>
        <span className="muted">№ {op.number}</span>
      </span>
      {second.length ? <span>{second.join(" · ")}</span> : null}
      <span className="board-reason">{op.reason}</span>
      {moment ? <span className="muted">{moment}</span> : null}
      {place.length ? <span className="muted">{place.join(" · ")}</span> : null}
      {people.length ? <span className="muted">{people.join(", ")}</span> : null}
      <span className="muted">
        {total ? t("service.board_progress", { done, total }) : t("service.no_jobs")}
      </span>
      {sum ? (
        <span className="muted">
          {t(sum.complete ? "service.board_sum" : "service.board_sum_partial", {
            // Whole or with both digits of the fraction: «4 500,50», not «4 500,5».
            sum: sum.amount.toLocaleString(i18n.language, {
              minimumFractionDigits: Number.isInteger(sum.amount) ? 0 : 2,
            }),
            currency: sum.currency,
          })}
        </span>
      ) : null}
      {/* Why the vehicle stands and whom to hurry (customer's decision of 26.12.2026). */}
      {waits.length ? (
        <span className="wait-lines">
          <WaitLines waits={waits} />
        </span>
      ) : null}
      {isOverdue(op, now) || op.new_findings || days > 0 || booking ? (
        <span className="board-marks">
          {isOverdue(op, now) ? <span className="badge danger">{t("service.board_overdue")}</span> : null}
          {op.new_findings ? <span className="badge warn">{t("findings.board", { n: op.new_findings })}</span> : null}
          {days > 0 ? <span className="badge">{t("service.board_days", { days })}</span> : null}
          {booking ? <span className="badge">{t("service.board_booking", { at: when(booking) })}</span> : null}
        </span>
      ) : null}
    </Link>
  );
}
