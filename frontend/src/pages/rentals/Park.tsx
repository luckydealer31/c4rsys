import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";

import type { RentalSummary, Vehicle } from "../../api/types";
import { Card, Loading } from "../../components/ui";
import { VehicleTypeIcon } from "../../components/VehicleTypeIcon";
import { companyPath, useCan, useCompany } from "../../layout/CompanyShell";
import { formatMoment } from "../../time";
import { useLocations } from "../settings/LocationsPage";
import { RowTags, useTagsOf } from "../tags/Tags";
import { FleetCells, fleetMatches, isFiltering, NO_FILTER, SearchHead, type FleetFilter } from "../vehicles/fleetColumns";
import { useRentals, useVehicles } from "../vehicles/VehiclesPage";

type Status = "free" | "rented";
// What the list is filtered by: the occupancy, or the vehicles whose rental is restricted.
const FILTERS: Status[] = ["free", "rented"];
const FLEET = ["own", "managed"] as const;

/** The park of the rental (customer's decisions of 17.11.2026): the own and the managed vehicles
 * — those a rental and a booking are made of; the client ones are in the garage only. A vehicle
 * on a warehouse is a stock item and is not shown. The list is filtered by the occupancy — free,
 * in a rental — and searched by the name, the ID, the plate and the VIN: the state is that of the moment, a booking of a later day does not make a vehicle
 * occupied and is a line under the state (customer's decision of 04.12.2026). A vehicle whose rental is restricted stays in the list, greyed: in place
 * of the buttons of its row stands the red mark «Restricted» with the reason under the pointer;
 * a restriction is not an occupancy, and such a vehicle is always in the list. A booking and a rental are begun from the row. */
export function Park() {
  const { t, i18n } = useTranslation();
  const company = useCompany();
  const can = useCan();
  const vehicles = useVehicles();
  const locations = useLocations().data?.locations ?? [];
  const rentals = useRentals(can("rental.view")).data?.rentals ?? [];
  const [status, setStatus] = useState<Status | "">("");
  // Each column is searched by its own line, opened by its heading (customer's decisions of
  // 07.12.2026); the table a line is typed in stays in place with nothing found.
  const [filter, setFilter] = useState<FleetFilter>(NO_FILTER);
  const [held, setHeld] = useState<string | null>(null);
  const tagsOf = useTagsOf("vehicle");
  const [shown, setShown] = useState<Set<string>>(new Set(FLEET));
  // Both switches are on at first; the last one that is on stays on.
  const toggle = (key: (typeof FLEET)[number]) => {
    if (shown.has(key) && shown.size === 1) return;
    const next = new Set(shown);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    setShown(next);
  };

  // What holds each vehicle: the rental it is in, and its bookings from the nearest one.
  const active = new Map<string, RentalSummary>();
  const booked = new Map<string, RentalSummary[]>();
  for (const rental of rentals) {
    if (rental.state === "active") active.set(rental.vehicle_card_id, rental);
    if (rental.state === "booked" && rental.booking) {
      booked.set(rental.vehicle_card_id, [...(booked.get(rental.vehicle_card_id) ?? []), rental]);
    }
  }
  for (const list of booked.values()) {
    list.sort((a, b) => (a.booking?.planned_start ?? "").localeCompare(b.booking?.planned_start ?? ""));
  }
  // One state for a vehicle: a rental going on comes before a booking waiting.
  const statusOf = (v: Vehicle): Status => (active.has(v.id) ? "rented" : "free");
  /** Restricted: not admitted to the rental, or under a manual restriction forbidding the issue. */
  const limited = (v: Vehicle) =>
    !v.rental_readiness.ready || (v.restriction?.state === "active" && v.restriction.forbid_rental_issue);
  // A restriction is not an occupancy: a restricted vehicle is free or in a rental like any other,
  // with the mark in its row, and is always in the list (customer's decision of 05.12.2026).
  const passes = (v: Vehicle) => (!status || statusOf(v) === status) && fleetMatches(v, filter, tagsOf(v.id));

  const fleet = (vehicles.data?.vehicles ?? []).filter(
    // A card in the archive is not a part of the park.
    (v) => FLEET.some((r) => r === v.relation) && v.storage === null && v.state !== "archived",
  );
  const list = fleet.filter((v) => shown.has(v.relation) && passes(v));
  const groups = [
    ...locations.map((l) => ({ id: l.id, name: l.name, zone: l.timezone, vehicles: list.filter((v) => v.location_id === l.id) })),
    {
      id: "none",
      name: t("vehicles.no_location"),
      zone: null,
      vehicles: list.filter((v) => !v.location_id || !locations.some((l) => l.id === v.location_id)),
    },
  ].filter((group) => group.vehicles.length > 0 || group.id === held);

  /** What restricts the rental of the vehicle: what its admission lacks and the manual
   * restriction that forbids the issue now. */
  const reasons = (v: Vehicle, zone: string): string[] => {
    const r = v.restriction;
    return [
      ...(v.rental_readiness.ready
        ? []
        : [`${t("rentals.park_not_admitted")}: ${v.rental_readiness.missing.map((code) => t(`vehicles.missing_${code}`)).join(", ")}`]),
      ...(r && r.state === "active" && r.forbid_rental_issue
        ? [
            `${r.custom_reason ? r.custom_reason.name : t(`vehicles.restriction_reason_${r.reason}`)}${
              r.ends_at ? ` · ${t("rentals.park_until", { when: formatMoment(r.ends_at, zone, i18n.language) })}` : ""
            }`,
          ]
        : []),
    ];
  };

  return (
    <>
      {/* One bar in both parks — of the rental and of the garage (customer's decision of
          06.12.2026): the kinds of vehicles at the left, glued into one control; at the right end —
          the occupancy. The list is searched by its columns. */}
      <div className="list-bar" data-testid="park-bar">
        <div className="toggle-group" role="group" aria-label={t("rentals.park_shown")}>
          {FLEET.map((key) => (
            <button key={key} type="button" aria-pressed={shown.has(key)} onClick={() => toggle(key)}>
              {t(`vehicles.tab_${key}`)}
            </button>
          ))}
        </div>
        <div className="bar-end">
          <div className="segmented" role="group" aria-label={t("vehicles.occupancy")}>
            <button type="button" aria-pressed={status === ""} onClick={() => setStatus("")}>
              {t("rentals.park_all")}
            </button>
            {FILTERS.map((key) => (
              <button key={key} type="button" aria-pressed={status === key} onClick={() => setStatus(key)}>
                {t(`rentals.park_${key}`)}
              </button>
            ))}
          </div>
        </div>
      </div>
      {vehicles.isLoading ? <Loading /> : null}
      {vehicles.data && groups.length === 0 ? (
        <Card>
          <p className="muted">{t(fleet.length ? "rentals.none_found" : "vehicles.none")}</p>
          {isFiltering(filter) ? (
            <button type="button" className="secondary" onClick={() => setFilter(NO_FILTER)}>
              {t("vehicles.search_reset")}
            </button>
          ) : null}
        </Card>
      ) : null}
      {groups.map((group) => {
        const zone = group.zone ?? company.timezone ?? "UTC";
        const when = (moment: string | null | undefined) => formatMoment(moment, zone, i18n.language);
        return (
          <Card key={group.id} title={group.name}>
            <div className="table-scroll">
              {/* The columns are of one width in every location, so they stand in one vertical. */}
              <table className="fleet-table">
                <colgroup>
                  <col />
                  <col className="col-model" />
                  <col className="col-plate" />
                  <col className="col-state" />
                  <col className="col-odometer" />
                  <col className="col-actions" />
                </colgroup>
                <thead>
                  <tr>
                    {(["name", "model", "plate"] as const).map((column) => (
                      <SearchHead
                        key={column}
                        column={column}
                        label={t(column === "name" ? "vehicles.name" : `vehicles.${column}_column`)}
                        filter={filter}
                        onChange={setFilter}
                        onHold={(on) => setHeld(on ? group.id : null)}
                      />
                    ))}
                    <th>{t("vehicles.occupancy")}</th>
                    <th>{t("vehicles.odometer")}</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {group.vehicles.length ? null : (
                    <tr>
                      <td colSpan={6} className="muted">
                        {t("rentals.none_found")}
                      </td>
                    </tr>
                  )}
                  {group.vehicles.map((vehicle) => {
                    const state = statusOf(vehicle);
                    const rental = active.get(vehicle.id);
                    const next = booked.get(vehicle.id)?.[0];
                    const restricted = limited(vehicle);
                    return (
                      <tr key={vehicle.id} className={restricted ? "limited" : undefined}>
                        <td>
                          <div className="vehicle-cell">
                            <VehicleTypeIcon
                              type={vehicle.characteristics.vehicle_type}
                              body={vehicle.characteristics.body_type}
                            />
                            <div>
                              <Link to={companyPath(company, `/vehicles/${vehicle.id}`)}>{vehicle.name}</Link>{" "}
                              {vehicle.relation === "managed" ? (
                                <span className="badge">{t("vehicles.relation_managed")}</span>
                              ) : null}{" "}
                              <RowTags tags={tagsOf(vehicle.id)} />
                              <div className="muted small">{vehicle.vehicle_id}</div>
                            </div>
                          </div>
                        </td>
                        <FleetCells vehicle={vehicle} />
                        <td data-label={t("vehicles.occupancy")}>
                          <span className={`badge ${state === "free" ? "ok" : "warn"}`}>{t(`rentals.park_${state}`)}</span>
                          {rental ? (
                            <div className="small">
                              <Link to={companyPath(company, `/rentals/${rental.id}`)}>
                                {rental.planned_end
                                  ? t("rentals.park_until", { when: when(rental.planned_end) })
                                  : t("rentals.park_rental")}
                              </Link>
                            </div>
                          ) : null}
                          {next?.booking ? (
                            <div className="small">
                              <Link to={companyPath(company, `/rentals/${next.id}`)}>
                                {t(next.booking.direct ? "rentals.park_rental_from" : "rentals.park_booking_from", {
                                  number: next.booking.number,
                                  when: when(next.booking.planned_start),
                                })}
                              </Link>
                            </div>
                          ) : null}
                        </td>
                        <td data-label={t("vehicles.odometer")}>
                          {vehicle.odometer ? `${Number(vehicle.odometer.value)} ${vehicle.odometer.unit}` : "—"}
                        </td>
                        <td className="actions-cell">
                          <div className="row-actions">
                            {/* In place of the buttons: the mark, the reason under the pointer. */}
                            {restricted ? (
                              <span
                                className="badge danger tip-left"
                                tabIndex={0}
                                role="note"
                                aria-label={`${t("rentals.park_limited")}: ${reasons(vehicle, zone).join("; ")}`}
                                data-tip={reasons(vehicle, zone).join("; ")}
                              >
                                {t("rentals.park_limited")}
                              </span>
                            ) : null}
                            {!restricted && can("rental.book") ? (
                              <Link
                                className="button secondary small-button"
                                to={companyPath(company, `/rentals/book?vehicle=${vehicle.id}`)}
                              >
                                {t("rentals.park_book")}
                              </Link>
                            ) : null}
                            {!restricted && state !== "rented" && can("rental.issue") ? (
                              <Link
                                className="button secondary small-button"
                                to={companyPath(company, `/rentals/new?vehicle=${vehicle.id}`)}
                              >
                                {t("rentals.park_issue")}
                              </Link>
                            ) : null}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </Card>
        );
      })}
    </>
  );
}
