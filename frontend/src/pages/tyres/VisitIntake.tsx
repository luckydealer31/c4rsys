import { useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";

import type { TyreCatalog, TyreIntakeVehicle, TyreVisit } from "../../api/types";
import { useCommand } from "../../api/useCommand";
import { MomentField, openingTime } from "../../components/MomentField";
import { ErrorMessage, Field, Loading, Modal } from "../../components/ui";
import { companyPath, useCan, useCompany } from "../../layout/CompanyShell";
import { companyToday, formatMoment, fromLocalInput } from "../../time";
import { useLocations } from "../settings/LocationsPage";
import {
  carBody,
  carNamed,
  ClientChoice,
  clientBody,
  clientNamed,
  NewCar,
  NO_CAR,
  VehicleFinder,
  type ChosenClient,
  type NewVehicle,
} from "../vehicles/IntakeParts";
import type { OwnerValue } from "../vehicles/OwnerCardPicker";
import { typedAs } from "../vehicles/typedAs";
import { CompositionFields, worksFor } from "./Composition";
import { tyreLocations, useTyreBoard, useTyreCatalog, useVisitRefresh, zoneOf } from "./hooks";
import { compositionBody, NOTHING, type Chosen } from "./price";
import { freePosts } from "./words";

/** How long an appointment may take, in minutes. PROPOSAL (agent). */
const LASTS = [15, 30, 45, 60, 90, 120];

export type IntakeOrder = { id: string; number: number };

/** The intake of a vehicle by its plate, now or at a time (customer's decision of 26.12.2026: the
 * live queue and the appointments). The plate finds the vehicle with its client and the size of
 * the last visit; what is not found is entered here. One command writes everything. `order` — the
 * works go into that order, together with what is in it. */
export function VisitIntake({
  onClose,
  timed = false,
  order,
  locationId,
}: {
  onClose: () => void;
  timed?: boolean;
  order?: IntakeOrder;
  locationId?: string;
}) {
  const { t, i18n } = useTranslation();
  const company = useCompany();
  const can = useCan();
  const catalog = useTyreCatalog();
  const [text, setText] = useState("");
  const [chosen, setChosen] = useState<TyreIntakeVehicle | "new" | null>(null);
  const zone = zoneOf(undefined, company);
  const mark = (v: TyreIntakeVehicle) => {
    const [open] = v.current;
    if (!open) return refusalOf(v) ? <span className="badge">{t(`errors.${refusalOf(v)}`)}</span> : null;
    return open.state === "planned" ? (
      <span className="badge ok">{t("tyres.found_planned", { at: formatMoment(open.planned_start, zone, i18n.language) })}</span>
    ) : (
      <span className="badge warn">{t("tyres.found_here", { number: open.number })}</span>
    );
  };
  const title = order ? t("tyres.into_order", { number: order.number }) : t(timed ? "tyres.book_title" : "tyres.accept_title");
  return (
    <Modal roomy title={title} onClose={onClose}>
      {chosen === null ? (
        <VehicleFinder<TyreIntakeVehicle>
          name="tyre-intake"
          path={`/c/${company.public_id}/tyres/intake/search`}
          text={text}
          setText={setText}
          onChoose={setChosen}
          mark={mark}
          line={(v) =>
            v.last
              ? t("tyres.last_visit", {
                  at: formatMoment(v.last.at, zone, i18n.language),
                  what: [v.last.radius ? `R${v.last.radius}` : "", ...v.last.works].filter(Boolean).join(", "),
                })
              : t("tyres.no_visits")
          }
          mayCreate={can("vehicle.create") || can("tyres.client_vehicle")}
          createRight={t("permissions.tyres_client_vehicle")}
        />
      ) : catalog.data ? (
        <IntakeForm
          vehicle={chosen === "new" ? null : chosen}
          typed={text}
          catalog={catalog.data}
          startTimed={timed}
          order={order}
          startLocation={locationId}
          onOther={() => setChosen(null)}
          onDone={onClose}
        />
      ) : (
        <>
          <ErrorMessage error={catalog.error as never} />
          {catalog.isLoading ? <Loading /> : null}
        </>
      )}
    </Modal>
  );
}

/** Why the vehicle cannot be taken in at all. */
function refusalOf(vehicle: TyreIntakeVehicle): string | null {
  if (vehicle.state === "archived") return "vehicle_archived";
  return vehicle.in_warehouse ? "vehicle_in_warehouse" : null;
}

/** The size of the last visit is offered again, without its works. */
function sizeOf(vehicle: TyreIntakeVehicle | null, catalog: TyreCatalog): Chosen {
  const active = (list: { id: string; state: string }[]) => new Set(list.filter((x) => x.state === "active").map((x) => x.id));
  const types = active(catalog.vehicle_types);
  const marks = active(catalog.surcharges);
  const only = types.size === 1 ? ([...types][0] ?? null) : null;
  const last = vehicle?.last;
  if (!last) return { ...NOTHING, vehicleType: only };
  return {
    ...NOTHING,
    vehicleType: last.vehicle_type_id && types.has(last.vehicle_type_id) ? last.vehicle_type_id : only,
    radius: last.radius,
    rear: last.rear_radius,
    surcharges: last.surcharge_ids.filter((id) => marks.has(id)),
  };
}

function IntakeForm({
  vehicle,
  typed,
  catalog,
  startTimed,
  order,
  startLocation,
  onOther,
  onDone,
}: {
  vehicle: TyreIntakeVehicle | null;
  typed: string;
  catalog: TyreCatalog;
  startTimed: boolean;
  order?: IntakeOrder;
  startLocation?: string;
  onOther: () => void;
  onDone: () => void;
}) {
  const { t, i18n } = useTranslation();
  const company = useCompany();
  const can = useCan();
  const refresh = useVisitRefresh();
  const locations = useLocations();
  const places = tyreLocations(locations.data?.locations);
  const here = vehicle?.current.find((v) => v.state !== "planned") ?? null;
  const awaited = (vehicle?.current ?? []).filter((v) => v.state === "planned");
  const refusal = vehicle ? refusalOf(vehicle) : null;

  const [car, setCar] = useState<NewVehicle>({ ...NO_CAR, ...typedAs(typed) });
  const [internal, setInternal] = useState(vehicle !== null && vehicle.relation !== "client");
  const [client, setClient] = useState<ChosenClient | null>(vehicle?.client ?? null);
  const [newClient, setNewClient] = useState<OwnerValue | null>(null);
  const [orderId, setOrderId] = useState("");
  const [composition, setComposition] = useState<Chosen>(() => sizeOf(vehicle, catalog));
  const [note, setNote] = useState("");
  const [timed, setTimed] = useState(startTimed);
  const [start, setStart] = useState("");
  const [lasts, setLasts] = useState(30);
  const [locationId, setLocationId] = useState(startLocation ?? "");
  const [postId, setPostId] = useState("");
  const create = useCommand<Record<string, unknown>, { visit: TyreVisit }>(`/c/${company.public_id}/tyres/visits`);

  const place = places.find((l) => l.id === locationId) ?? (places.length === 1 ? places[0] : undefined);
  const zone = zoneOf(place, company);
  const board = useTyreBoard(timed ? undefined : place?.id);
  const free = board.data ? freePosts(board.data) : [];
  const posts = catalog.posts.filter((p) => p.location_id === place?.id && p.state === "active");
  // The orders of this client that are still open: the works may be gathered in one of them.
  const orders = client && client.id === vehicle?.client?.id ? vehicle.client.open_orders : [];
  const works = worksFor(catalog);

  const ready =
    Boolean(place) &&
    (vehicle !== null || carNamed(car)) &&
    (order !== undefined || internal || client !== null || clientNamed(newClient)) &&
    (!timed || start !== "");

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!ready || create.pending) return;
    const begins = timed ? fromLocalInput(start, zone) : null;
    const result = await create.run({
      location_id: place?.id,
      ...(vehicle ? { vehicle_card_id: vehicle.id } : { vehicle: carBody(car) }),
      ...(order
        ? { order_id: order.id }
        : internal
          ? { internal: true }
          : orders.some((o) => o.id === orderId)
            ? { order_id: orderId }
            : clientBody(client, newClient)),
      ...compositionBody(works, composition),
      note: note.trim(),
      ...(begins ? { planned_start: begins, planned_end: new Date(Date.parse(begins) + lasts * 60_000).toISOString() } : {}),
      post_id: (timed ? posts : free).some((p) => p.id === postId) ? postId : null,
    });
    if (!result) return;
    await refresh();
    onDone();
  }

  const known =
    create.error?.code === "VEHICLE_ALREADY_HERE" ? (create.error.params as { card_id: string; name: string; state: string }) : null;

  return (
    <form className="stack" onSubmit={submit}>
      <div className="intake-vehicle">
        <div>
          <strong>{vehicle ? vehicle.name : t("service.intake_new_title")}</strong>
          {vehicle?.plate && !vehicle.name.includes(vehicle.plate) ? ` · ${vehicle.plate}` : ""}
          {vehicle ? <span className="muted small"> {t(`vehicles.relation_${vehicle.relation}`)}</span> : null}
        </div>
        <button type="button" className="secondary" onClick={onOther}>
          {t("service.intake_other")}
        </button>
      </div>
      {vehicle ? null : <NewCar car={car} set={(change) => setCar({ ...car, ...change })} />}
      {vehicle?.last ? (
        <p className="muted small">
          {t("tyres.last_visit", { at: formatMoment(vehicle.last.at, zone, i18n.language), what: vehicle.last.works.join(", ") })}
        </p>
      ) : null}

      {here ? (
        <p className={startTimed ? "muted small" : "alert warn"}>
          {t("tyres.found_here", { number: here.number })}.{" "}
          <Link to={companyPath(company, `/tyres/visits/${here.id}`)}>{t("tyres.open")}</Link>
        </p>
      ) : null}
      {here && !startTimed ? null : refusal && vehicle ? (
        <p className="alert warn">
          {t(`errors.${refusal}`)} <Link to={companyPath(company, `/vehicles/${vehicle.id}`)}>{t("vehicles.already_here_open")}</Link>
        </p>
      ) : (
        <>
          {awaited.map((v) => (
            <Awaited key={v.id} visit={v} zone={zone} onDone={onDone} />
          ))}
          {order ? null : (
            <>
              {vehicle && vehicle.relation !== "client" ? (
                <label className="small">
                  <input type="checkbox" checked={internal} onChange={() => setInternal(!internal)} /> {t("orders.internal_order")}
                </label>
              ) : null}
              {internal ? null : (
                <ClientChoice client={client} setClient={setClient} newClient={newClient} setNewClient={setNewClient} />
              )}
              {!internal && orders.length ? (
                <Field label={t("orders.order")} info={t("tyres.order_info")}>
                  <select value={orderId} onChange={(e) => setOrderId(e.target.value)}>
                    <option value="">{t("tyres.new_order")}</option>
                    {orders.map((o) => (
                      <option key={o.id} value={o.id}>
                        {t("tyres.to_order", { number: o.number })}
                      </option>
                    ))}
                  </select>
                </Field>
              ) : null}
            </>
          )}
          <CompositionFields catalog={catalog} locationId={place?.id ?? ""} value={composition} onChange={setComposition} />
          <Field label={t("tyres.note")}>
            <input value={note} maxLength={2000} onChange={(e) => setNote(e.target.value)} />
          </Field>
          {/* While it stands here it may only be given a time of the next visit. */}
          {here ? null : (
            <div className="segmented tyre-when" role="group" aria-label={t("tyres.when")}>
              {[false, true].map((later) => (
                <button key={String(later)} type="button" aria-pressed={timed === later} onClick={() => { setTimed(later); setPostId(""); }}>
                  {t(later ? "tyres.at_time" : "tyres.now")}
                </button>
              ))}
            </div>
          )}
          <div className="row thirds">
            {places.length > 1 || !place ? (
              <Field label={t("tyres.location")}>
                <select value={place?.id ?? ""} onChange={(e) => { setLocationId(e.target.value); setPostId(""); }}>
                  {place ? null : <option value="">—</option>}
                  {places.map((l) => (
                    <option key={l.id} value={l.id}>
                      {l.name}
                    </option>
                  ))}
                </select>
              </Field>
            ) : null}
            {timed ? (
              <>
                <Field label={t("tyres.starts")}>
                  <MomentField
                    value={start}
                    onChange={setStart}
                    today={companyToday(zone)}
                    opening={(day) => openingTime(place ? [place] : [], "tyres", day)}
                  />
                </Field>
                <Field label={t("tyres.lasts")}>
                  <select value={lasts} onChange={(e) => setLasts(Number(e.target.value))}>
                    {LASTS.map((n) => (
                      <option key={n} value={n}>
                        {t("tyres.minutes", { count: n })}
                      </option>
                    ))}
                  </select>
                </Field>
                {posts.length ? (
                  <Field label={t("tyres.post")}>
                    <select value={postId} onChange={(e) => setPostId(e.target.value)}>
                      <option value="">{t("tyres.any_post")}</option>
                      {posts.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name}
                        </option>
                      ))}
                    </select>
                  </Field>
                ) : null}
              </>
            ) : can("tyres.work") && free.length ? (
              // Who puts the vehicles on the posts may put it there at once.
              <Field label={t("tyres.where")}>
                <select value={postId} onChange={(e) => setPostId(e.target.value)}>
                  <option value="">{t("tyres.into_queue")}</option>
                  {free.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </Field>
            ) : null}
          </div>
          {known ? (
            <p className="alert warn">
              {t(known.state === "archived" ? "vehicles.already_archived" : "vehicles.already_here", { name: known.name })}{" "}
              <Link to={companyPath(company, `/vehicles/${known.card_id}`)}>{t("vehicles.already_here_open")}</Link>
            </p>
          ) : (
            <ErrorMessage error={create.error} />
          )}
          <div className="actions">
            <button type="submit" disabled={!ready || create.pending}>
              {t(timed ? "tyres.book" : "tyres.accept")}
            </button>
          </div>
        </>
      )}
    </form>
  );
}

/** The vehicle has an appointment: it came by it, and nothing is entered again. */
function Awaited({ visit, zone, onDone }: { visit: TyreIntakeVehicle["current"][number]; zone: string; onDone: () => void }) {
  const { t, i18n } = useTranslation();
  const company = useCompany();
  const refresh = useVisitRefresh();
  const arrive = useCommand<Record<string, unknown>, unknown>(`/c/${company.public_id}/tyres/visits/${visit.id}/arrive`);
  return (
    <div className="alert ok intake-vehicle">
      <span>{t("tyres.has_appointment", { number: visit.number, at: formatMoment(visit.planned_start, zone, i18n.language) })}</span>
      <button
        type="button"
        disabled={arrive.pending}
        onClick={() =>
          void arrive.run({ expected_version: visit.version }).then(async (r) => {
            if (!r) return;
            await refresh();
            onDone();
          })
        }
      >
        {t("tyres.came")}
      </button>
      <ErrorMessage error={arrive.error} />
    </div>
  );
}
