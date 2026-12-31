import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";

import type { RentalSummary, Vehicle } from "../../api/types";
import { Card, FilterTabs, Loading } from "../../components/ui";
import { useColumns } from "../../components/columns";
import { useKept } from "../../components/kept";
import { VehicleTypeIcon } from "../../components/VehicleTypeIcon";
import { companyPath, useCan, useCompany } from "../../layout/CompanyShell";
import { InSubBar } from "../../layout/SubBar";
import { formatMoment } from "../../time";
import { DueMark, DueSwitch } from "../service/DueMark";
import { dueByVehicle } from "../service/groups";
import { HOLDING_STATES, useMaintenanceDue, useServiceOperations } from "../service/hooks";
import { useLocations } from "../settings/LocationsPage";
import { RowTags, TagsHead, useTagsOf } from "../tags/Tags";
import { FleetHeads, fleetRows, SpecCells, SpecCols, specsOf, isNarrowed, modelOf, NO_LOOK, rentalLimited, StateDot, type FleetLook, type StateTone } from "../vehicles/fleetColumns";
import { RestrictionModal } from "../vehicles/VehicleLifecycle";
import { useRentals, useVehicles } from "../vehicles/VehiclesPage";

type Status = "free" | "rented";
// What the list is filtered by: the occupancy, or the vehicles whose rental is restricted.
const FLEET = ["own", "managed"] as const;

/** The park of the rental (customer's decisions of 17.11.2026): the own and the managed vehicles
 * — those a rental and a booking are made of; the client ones are in the garage only. A vehicle
 * on a warehouse is a stock item and is not shown. The list is filtered by the occupancy — free,
 * in a rental — and searched by the name, the ID, the plate and the VIN: the state is that of the moment, a booking of a later day does not make a vehicle
 * occupied and is a line under the state (customer's decision of 04.12.2026). A vehicle whose rental is restricted stays in the list, greyed: in place
 * of the buttons of its row stands the red mark «Restricted» with the reason under the pointer;
 * a restriction is not an occupancy, and such a vehicle is always in the list. A booking and a rental are begun from the row. */
export function Park({ q = "" }: { q?: string }) {
  const { t, i18n } = useTranslation();
  const company = useCompany();
  const can = useCan();
  const vehicles = useVehicles();
  const locations = useLocations().data?.locations ?? [];
  const rentals = useRentals(can("rental.view")).data?.rentals ?? [];
  // The vehicles the service holds now: accepted or in work.
  const operations = useServiceOperations("", can("service.view")).data?.operations ?? [];
  const serviced = new Set(operations.filter((o) => HOLDING_STATES.includes(o.state)).map((o) => o.vehicle_card_id));
  // The vehicles whose maintenance is required or soon (customer's decision of 26.12.2026).
  const maintenance = useMaintenanceDue();
  const due = dueByVehicle(maintenance.data?.due ?? []);
  // One list, as in the garage (customer's decision of 07.12.2026): the location is a column,
  // the headings open the order and the choice of their columns.
  // What the list is narrowed by — the columns, the tags and the occupancy — is kept for the
  // user (customer's decisions of 08.12.2026). The park is not divided into the own and the
  // managed vehicles: the owner must not weigh on what is given out; and it has no filter of
  // those in a rental — they are among the rentals (customer's decisions of 11.12.2026). What
  // was kept of these two before is left unread.
  const cols = useColumns("park");
  const [kept, keep] = useKept<{ look: FleetLook; tags: string[]; status: string; due: boolean }>(`rental:${company.public_id}`, {
    look: NO_LOOK,
    tags: [],
    status: "",
    due: false,
  });
  const look = { ...NO_LOOK, ...kept.look, specs: kept.look.specs ?? {} };
  const setLook = (next: FleetLook) => keep({ look: next });
  const status: "" | "free" = kept.status === "free" ? "free" : "";
  const setStatus = (next: "" | "free") => keep({ status: next });
  // The vehicle whose restriction is opened in a window over the list.
  const [restricting, setRestricting] = useState<string | null>(null);
  const tagsOf = useTagsOf("vehicle");
  // The tags the list is narrowed by: a vehicle is shown when it carries every chosen one.
  const tagIds = kept.tags;
  const setTagIds = (next: string[]) => keep({ tags: next });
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
  const limited = rentalLimited;
  // A restriction is not an occupancy: a restricted vehicle is free or in a rental like any other,
  // with the mark in its row, and is always in the list (customer's decision of 05.12.2026).

  const fleet = (vehicles.data?.vehicles ?? []).filter(
    // A card in the archive is not a part of the park.
    (v) => FLEET.some((r) => r === v.relation) && v.storage === null && v.state !== "archived",
  );
  // How many vehicles a tab holds stands beside its name, in brackets (customer's remark of
  // 11.12.2026): of the whole park, whatever the columns and the tags narrow the list to.
  const counted = (name: string, count: number) => (vehicles.data ? `${name} (${count})` : name);
  const placeOf = (v: Vehicle) => locations.find((l) => l.id === v.location_id)?.name ?? t("vehicles.no_location");
  // The search of the section (customer's decision of 12.12.2026): by what a row shows — the
  // name, the make and model, the plate, the VIN, the owner, the location — and by a tag.
  const asked = q.trim().toLowerCase();
  const found = (v: Vehicle) =>
    !asked ||
    [v.name, modelOf(v), v.characteristics.plate, v.characteristics.vin, v.vehicle_id, v.owner?.name, placeOf(v), ...tagsOf(v.id).map((tag) => tag.name)].some(
      (word) => (word ?? "").toLowerCase().includes(asked),
    );
  // Without an answer about the maintenance the list is not narrowed by it.
  const dueOnly = kept.due && (maintenance.isLoading || Boolean(maintenance.data));
  const scoped = fleet.filter((v) => (!status || statusOf(v) === status) && (!dueOnly || due.has(v.id)) && found(v));
  // The column of the tags offers the tags the vehicles of the park carry, as in the garage
  // (customer's remark of 07.12.2026).
  const carried = new Set(scoped.flatMap((v) => tagsOf(v.id).map((tag) => tag.id)));
  const list = fleetRows(scoped, look, tagsOf, placeOf, locations.map((l) => l.name)).filter((v) =>
    tagIds.every((id) => tagsOf(v.id).some((tag) => tag.id === id)),
  );
  // What the ticks of a column offer: what the park has.
  const distinct = (values: string[]) => [...new Set(values)].sort((x, y) => x.localeCompare(y, undefined, { numeric: true }));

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
    <div>
      {/* The filter of the list is tabs under the tabs: all the vehicles and the free ones
          (customer's decision of 11.12.2026). A vehicle is not created from here: that is done
          in the garage. */}
      <InSubBar>
      <div className="tabs-bar" data-testid="park-bar">
        <FilterTabs
          label={t("vehicles.occupancy")}
          items={[
            ["", counted(t("rentals.park_all"), fleet.length)],
            ["free", counted(t("rentals.park_free"), fleet.filter((v) => statusOf(v) === "free").length)],
          ]}
          value={status}
          onChange={setStatus}
        />
        {/* Together with the occupancy: the free ones that need maintenance. */}
        <div className="tabs-after">
          <DueSwitch count={fleet.filter((v) => due.has(v.id)).length} on={dueOnly} onChange={(on) => keep({ due: on })} />
        </div>
      </div>
      </InSubBar>
      {vehicles.isLoading || (dueOnly && maintenance.isLoading) ? <Loading /> : null}
      {vehicles.data && fleet.length === 0 ? (
        <Card>
          <p className="muted">{t("vehicles.none")}</p>
        </Card>
      ) : null}
      {vehicles.data && fleet.length ? (
        <Card>
          {cols.button}
          <div className="table-scroll">
            <table className="fleet-table flat dotted" ref={cols.ref}>
              <colgroup>
                <col className="col-dot" />
                <col className="col-body" />
                <col className="col-name" />
                <col className="col-model" />
                <col className="col-plate" />
                <col className="col-odometer" />
                <col className="col-tags" />
                <col className="col-owner" />
                <SpecCols />
                <col className="col-location" />
              </colgroup>
              <FleetHeads
                dot
                look={look}
                onChange={setLook}
                models={distinct(scoped.map(modelOf))}
                plates={distinct(scoped.map((v) => v.characteristics.plate ?? ""))}
                bodies={distinct(scoped.map((v) => v.characteristics.body_type ?? ""))}
                specs={specsOf(scoped)}
                locations={distinct(scoped.map(placeOf))}
                odometer={t("vehicles.odometer")}
                tags={<TagsHead kind="vehicle" chosen={tagIds} onChange={setTagIds} only={carried} />}
                rest={[]}
              />
              <tbody>
                  {list.map((vehicle) => {
                    const zone = locations.find((l) => l.id === vehicle.location_id)?.timezone ?? company.timezone ?? "UTC";
                    const when = (moment: string | null | undefined) => formatMoment(moment, zone, i18n.language);
                    const state = statusOf(vehicle);
                    const rental = active.get(vehicle.id);
                    const next = booked.get(vehicle.id)?.[0];
                    const restricted = limited(vehicle);
                    // One dot: a rental going on, then the service, then a restriction, else free.
                    const tone: StateTone =
                      state === "rented" ? "rented" : serviced.has(vehicle.id) ? "service" : restricted ? "limited" : "free";
                    const tip = [
                      t(tone === "limited" ? "rentals.park_limited" : `rentals.park_${tone}`),
                      ...(restricted ? [`${tone === "limited" ? "" : `${t("rentals.park_limited")}: `}${reasons(vehicle, zone).join("; ")}`] : []),
                    ].join(tone === "limited" ? ": " : " · ");
                    return (
                      <tr key={vehicle.id} className={restricted ? "limited" : undefined}>
                        {/* The state is a dot at the start of the row, pressed: what is done
                            with the vehicle opens under it — a rental, a booking, a service,
                            the restriction (customer's decision of 07.12.2026). A vehicle in
                            a rental is booked for later, not issued; a restricted one is
                            neither booked nor issued, and the reason is under the pointer. The
                            dot, the picture and the name are cells of their own (customer's
                            remark of 12.12.2026). */}
                        <td className="dot-cell">
                          <StateDot
                            label={tip}
                            tone={tone}
                            items={[
                              ...(!restricted && state !== "rented" && can("rental.issue")
                                ? [{ to: companyPath(company, `/rentals/new?vehicle=${vehicle.id}`), text: t("rentals.park_menu_rental") }]
                                : []),
                              ...(!restricted && can("rental.book")
                                ? [{ to: companyPath(company, `/rentals/book?vehicle=${vehicle.id}`), text: t("rentals.park_menu_booking") }]
                                : []),
                              ...(can("service.create")
                                ? [{ to: companyPath(company, `/service/operations/new?vehicle=${vehicle.id}`), text: t("nav.service") }]
                                : []),
                              ...((
                                vehicle.restriction
                                  ? can("vehicle.restriction.change") || can("vehicle.restriction.lift")
                                  : can("vehicle.restriction.set")
                              )
                                ? [{ onClick: () => setRestricting(vehicle.id), text: t("rentals.park_menu_restriction") }]
                                : []),
                            ]}
                          />
                        </td>
                        <td className="body-cell">
                          <VehicleTypeIcon
                            type={vehicle.characteristics.vehicle_type}
                            body={vehicle.characteristics.body_type}
                          />
                        </td>
                        <td className="name-cell">
                          {/* The managed ones carry no mark, as in the garage (customer's
                              remark of 07.12.2026): the pair over the list tells them apart. */}
                          <Link to={companyPath(company, `/vehicles/${vehicle.id}`)}>{vehicle.name}</Link>
                          <div className="muted small">{vehicle.vehicle_id}</div>
                          {/* What holds the vehicle and what waits for it stand under its name. */}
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
                          <DueMark rules={due.get(vehicle.id)} />
                        </td>
                        <td data-label={t("vehicles.model_column")}>
                          <span>{modelOf(vehicle)}</span>
                        </td>
                        <td data-label={t("vehicles.plate_column")}>
                          {vehicle.characteristics.plate ? <span>{vehicle.characteristics.plate}</span> : null}
                        </td>
                        <td className="odometer-cell" data-label={t("vehicles.odometer")}>
                          {vehicle.odometer ? `${Number(vehicle.odometer.value)} ${vehicle.odometer.unit}` : null}
                          <DueMark rules={due.get(vehicle.id)} />
                        </td>
                        <td data-label={t("tags.title")}>
                          <RowTags tags={tagsOf(vehicle.id)} />
                        </td>
                        <td data-label={t("ownership.owner")}>{vehicle.owner?.name || null}</td>
                        <SpecCells vehicle={vehicle} />
                        <td className="last-place" data-label={t("vehicles.location")}>
                          <span>{placeOf(vehicle)}</span>
                        </td>
                      </tr>
                    );
                  })}
              </tbody>
            </table>
          </div>
          {list.length === 0 && !(dueOnly && maintenance.isLoading) && (isNarrowed(look) || status || dueOnly || tagIds.length) ? <p className="muted">{t("rentals.none_found")}</p> : null}
        </Card>
      ) : null}
      {fleet
        .filter((vehicle) => vehicle.id === restricting)
        .map((vehicle) => (
          <RestrictionModal key={vehicle.id} vehicle={vehicle} onClose={() => setRestricting(null)} />
        ))}
    </div>
  );
}
