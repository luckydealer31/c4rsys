import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";

import { useApi } from "../../api/queries";
import type { Delivery, Vehicle, VehicleMove } from "../../api/types";
import { Card, Modal } from "../../components/ui";
import { companyPath, useCan, useCompany } from "../../layout/CompanyShell";
import { formatMoment } from "../../time";
import { useLocations } from "../settings/LocationsPage";
import { NewTripForm, routeText, tripStart, useMayRecord } from "../trips/TripsPage";

/** The trips of the vehicle, in the same look as in the section of trips (customer's decision of
 * 15.12.2026): the same table, the same window of a trip, and the same window of a new one — a
 * planned trip or one that already happened (§ 8.5.2, § 15.1.3–15.1.5; decision Д-1). The moves
 * of stage 1 have no trip of their own: they stand in the same table by their order. */
export function VehicleMoves({ vehicle }: { vehicle: Vehicle }) {
  const { t, i18n } = useTranslation();
  const company = useCompany();
  const can = useCan();
  const client = useQueryClient();
  const locations = useLocations();
  const all = locations.data?.locations ?? [];
  const names = new Map(all.map((l) => [l.id, l.name]));
  // A move is shown in the time zone of the location it started from.
  const zones = new Map(all.map((l) => [l.id, l.timezone ?? company.timezone ?? "UTC"]));
  const zone = all.find((l) => l.id === vehicle.location_id)?.timezone ?? company.timezone ?? "UTC";
  const key = ["vehicle-moves", company.public_id, vehicle.id];
  const moves = useApi<{ moves: VehicleMove[] }>(key, `/c/${company.public_id}/vehicles/${vehicle.id}/moves`);
  const trips = useApi<{ deliveries: Delivery[] }>(
    ["deliveries", company.public_id, "vehicle", vehicle.id],
    `/c/${company.public_id}/deliveries?vehicle_card_id=${vehicle.id}`,
    can("delivery.view") || can("vehicle.move"),
  );
  const mayRecord = useMayRecord();
  const mayAdd = (can("delivery.create") || mayRecord) && vehicle.location_id !== null;
  const [adding, setAdding] = useState(false);
  const items = moves.data?.moves ?? [];
  const trip = trips.data?.deliveries ?? [];
  return (
    <Card>
      {mayAdd ? (
        <div className="actions trip-add">
          <button type="button" className="secondary small" onClick={() => setAdding(true)}>
            {t("trips.new")}
          </button>
        </div>
      ) : null}
      {items.length === 0 && trip.length === 0 ? <p className="muted">{t("moves.none")}</p> : null}
      {items.length || trip.length ? (
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th>{t("rentals.number_column")}</th>
                <th>{t("trips.route")}</th>
                <th>{t("trips.start_column")}</th>
                <th>{t("trips.driver")}</th>
                <th>{t("orders.state")}</th>
              </tr>
            </thead>
            <tbody>
              {trip.map((d) => (
                <tr key={d.id}>
                  <td>
                    {/* Opens in the window of the trip: `TripWindows` catches the link. */}
                    <Link to={companyPath(company, `/trips/${d.id}`)}>№ {d.number}</Link>
                  </td>
                  <td className="small">{routeText(d, all, t)}</td>
                  <td className="small">{tripStart(d) ? formatMoment(tripStart(d), zones.get(d.from.location) ?? zone, i18n.language) : "—"}</td>
                  <td>{d.driver_name ?? t("trips.no_driver")}</td>
                  <td>
                    <span className={`badge ${["completed", "terminated", "cancelled"].includes(d.state) ? "" : "warn"}`}>{t(`trips.state_${d.state}`)}</span>
                  </td>
                </tr>
              ))}
              {items.map((m) => (
                <tr key={m.id}>
                  <td>{can("order.view") ? <Link to={companyPath(company, `/orders/${m.order_id}`)}>{t("rentals.open_order")}</Link> : "—"}</td>
                  <td className="small">
                    {names.get(m.from_location_id) ?? "—"} → {names.get(m.to_location_id) ?? "—"}
                  </td>
                  <td className="small">{formatMoment(m.actual_start, zones.get(m.from_location_id) ?? zone, i18n.language)}</td>
                  <td>{m.driver.name || "—"}</td>
                  <td>
                    <span className="badge">{t("trips.state_completed")}</span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
      {adding ? (
        <Modal roomy title={t("trips.new")} onClose={() => setAdding(false)}>
          <NewTripForm
            orderId={null}
            vehicle={vehicle.id}
            onCreated={async () => {
              setAdding(false);
              for (const k of [key, ["locations", company.public_id]]) await client.invalidateQueries({ queryKey: k });
            }}
          />
        </Modal>
      ) : null}
    </Card>
  );
}
