import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { Link, useNavigate } from "react-router";

import type { IntakeVehicle, ServiceOperation } from "../../api/types";
import { useCommand } from "../../api/useCommand";
import { ErrorMessage, Field, Modal } from "../../components/ui";
import { companyPath, useCan, useCompany } from "../../layout/CompanyShell";
import { formatMoment } from "../../time";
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
import { IntakeFindings } from "./Findings";
import {
  HOLDING_STATES,
  OPERATION_KEYS,
  serviceLocations,
  useServiceOperations,
  useServicePosts,
  useServiceWorks,
  zoneOf,
} from "./hooks";
import { insideNow, recordsOf, refusalOf, typedAs } from "./intake";
import { NOTHING_CHOSEN } from "./sets";
import { WorkPicker } from "./WorkSets";

/** The intake of a vehicle by its plate (customer's decision of 25.12.2026): the plate finds the
 * vehicle with its client and earlier visits; what is not found is entered here; then the reason
 * and «Accept». Everything is written by one command, so a refusal leaves nothing half-made. */
export function IntakeWindow({ onClose }: { onClose: () => void }) {
  const { t, i18n } = useTranslation();
  const company = useCompany();
  const can = useCan();
  const [text, setText] = useState("");
  const [chosen, setChosen] = useState<IntakeVehicle | "new" | null>(null);
  const zone = zoneOf(undefined, company);
  /** What stands beside the name of a found vehicle: it is in the service, or has a record. */
  const mark = (v: IntakeVehicle) => {
    const inside = insideNow(v);
    const [record] = recordsOf(v);
    const refusal = refusalOf(v);
    if (inside) return <span className="badge warn">{t("service.intake_inside", { number: inside.number })}</span>;
    if (refusal) return <span className="badge">{t(`errors.${refusal}`)}</span>;
    if (!record) return null;
    return (
      <span className="badge ok">
        {record.planned_start
          ? t("service.intake_record_at", { at: formatMoment(record.planned_start, zone, i18n.language) })
          : t("service.intake_record", { number: record.number })}
      </span>
    );
  };
  const line = (v: IntakeVehicle) => {
    const last = v.visits[0];
    return last
      ? t("service.intake_last_visit", { at: formatMoment(last.at, zone, i18n.language), reason: last.reason })
      : t("service.intake_no_visits");
  };
  return (
    <Modal roomy title={t("service.accept_title")} onClose={onClose}>
      {chosen === null ? (
        <VehicleFinder<IntakeVehicle>
          name="service-intake"
          path={`/c/${company.public_id}/service/intake/search`}
          text={text}
          setText={setText}
          onChoose={setChosen}
          mark={mark}
          line={line}
          mayCreate={can("vehicle.create") || can("service.client_vehicle")}
          createRight={t("permissions.service_client_vehicle")}
        />
      ) : (
        <IntakeForm
          vehicle={chosen === "new" ? null : chosen}
          typed={text}
          onOther={() => setChosen(null)}
        />
      )}
    </Modal>
  );
}

function IntakeForm({
  vehicle,
  typed,
  onOther,
}: {
  vehicle: IntakeVehicle | null;
  typed: string;
  onOther: () => void;
}) {
  const { t, i18n } = useTranslation();
  const company = useCompany();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const locations = useLocations();
  const works = useServiceWorks();
  const posts = useServicePosts();
  const inService = useServiceOperations("active=1");
  const places = serviceLocations(locations.data?.locations);
  const records = vehicle ? recordsOf(vehicle) : [];
  const inside = vehicle ? insideNow(vehicle) : null;
  const refusal = vehicle ? refusalOf(vehicle) : null;

  const [car, setCar] = useState<NewVehicle>({ ...NO_CAR, ...typedAs(typed) });
  // A vehicle that has a record came by it, unless another reason is chosen — PROPOSAL (agent).
  const [recordId, setRecordId] = useState(records[0]?.id ?? "");
  const record = records.find((r) => r.id === recordId) ?? null;
  // An own or managed vehicle is served for the company itself, unless a client is chosen (§ 16.6.8).
  const [internal, setInternal] = useState(vehicle !== null && vehicle.relation !== "client");
  const [client, setClient] = useState<ChosenClient | null>(vehicle?.client ?? null);
  const [newClient, setNewClient] = useState<OwnerValue | null>(null);
  const [reason, setReason] = useState("");
  const [chosen, setChosen] = useState(NOTHING_CHOSEN);
  const [locationId, setLocationId] = useState(vehicle?.location_id ?? "");
  const [postId, setPostId] = useState<string | null>(null);
  const accept = useCommand<Record<string, unknown>, { operation: ServiceOperation }>(
    `/c/${company.public_id}/service/intake`,
  );
  const reasonField = useRef<HTMLTextAreaElement>(null);
  // Of a known vehicle only the reason is asked; a new one begins with its own fields.
  useEffect(() => {
    if (vehicle) reasonField.current?.focus();
  }, [recordId, vehicle]);

  // § 16.2.2: a single available service location is set by itself.
  const place = record
    ? places.find((l) => l.id === record.location_id)
    : (places.find((l) => l.id === locationId) ?? (places.length === 1 ? places[0] : undefined));
  const zone = zoneOf(place, company);
  const placePosts = (posts.data?.posts ?? []).filter((p) => p.location_id === place?.id && p.state === "active");
  const takenPosts = new Set(
    (inService.data?.operations ?? [])
      // One opened again after its finish holds no post (§ 16.8.2).
      .filter((o) => HOLDING_STATES.includes(o.state) && !o.post_released_at && !o.finished_at)
      .map((o) => o.post_id),
  );
  const wanted = postId ?? record?.post_id ?? "";
  const post = placePosts.some((p) => p.id === wanted) ? wanted : "";
  const active = (works.data?.works ?? []).filter((w) => w.state === "active");

  const clientReady =
    internal || client !== null || clientNamed(newClient);
  const ready = record ? Boolean(place) : Boolean(place && reason.trim() && clientReady && (vehicle || carNamed(car)));

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!ready || accept.pending) return;
    let body: Record<string, unknown>;
    if (record) {
      body = { operation_id: record.id, expected_version: record.version, post_id: post || null };
    } else {
      body = { location_id: place?.id, post_id: post || null, reason, work_ids: chosen.works, set_ids: chosen.sets };
      if (vehicle) body.vehicle_card_id = vehicle.id;
      else body.vehicle = carBody(car);
      if (internal) body.internal = true;
      else Object.assign(body, clientBody(client, newClient));
    }
    const result = await accept.run(body);
    if (!result) return;
    await Promise.all(
      [...OPERATION_KEYS, "clients"].map((key) => queryClient.invalidateQueries({ queryKey: [key] })),
    );
    navigate(companyPath(company, `/service/operations/${result.operation.id}`));
  }

  const here =
    accept.error?.code === "VEHICLE_ALREADY_HERE"
      ? (accept.error.params as { card_id: string; name: string; state: string })
      : null;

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
      {vehicle ? <IntakeFindings findings={vehicle.findings} /> : null}
      {vehicle ? <Visits vehicle={vehicle} zone={zone} /> : <NewCar car={car} set={(change) => setCar({ ...car, ...change })} />}

      {inside ? (
        <p className="alert warn">
          {t("service.intake_inside", { number: inside.number })}: {inside.reason}.{" "}
          <Link to={companyPath(company, `/service/operations/${inside.id}`)}>{t("service.schedule_open")}</Link>
        </p>
      ) : refusal && vehicle ? (
        <p className="alert warn">
          {t(`errors.${refusal}`)}{" "}
          <Link to={companyPath(company, `/vehicles/${vehicle.id}`)}>{t("vehicles.already_here_open")}</Link>
        </p>
      ) : (
        <>
          {records.length ? (
            <fieldset className="intake-records">
              <legend>{t("service.intake_by")}</legend>
              {records.map((r) => (
                <label key={r.id}>
                  <input type="radio" name="record" checked={recordId === r.id} onChange={() => { setRecordId(r.id); setPostId(null); }} />{" "}
                  {t("service.intake_record", { number: r.number })}
                  {r.planned_start
                    ? `, ${formatMoment(r.planned_start, zoneOf(places.find((l) => l.id === r.location_id), company), i18n.language)}`
                    : ""}
                  : {r.reason}
                </label>
              ))}
              <label>
                <input type="radio" name="record" checked={recordId === ""} onChange={() => { setRecordId(""); setPostId(null); }} />{" "}
                {t("service.intake_fresh")}
              </label>
            </fieldset>
          ) : null}
          {record ? null : (
            <>
              {vehicle && vehicle.relation !== "client" ? (
                <label className="small">
                  <input type="checkbox" checked={internal} onChange={() => setInternal(!internal)} />{" "}
                  {t("orders.internal_order")}
                </label>
              ) : null}
              {internal ? null : (
                <ClientChoice client={client} setClient={setClient} newClient={newClient} setNewClient={setNewClient} />
              )}
              <Field label={t("service.reason")}>
                <textarea ref={reasonField} value={reason} onChange={(e) => setReason(e.target.value)} rows={2} />
              </Field>
              {active.length ? (
                <details className="intake-works">
                  <summary>
                    {t("service.works")}
                    <span className="muted small">
                      {" "}
                      {chosen.works.length ? active.filter((w) => chosen.works.includes(w.id)).map((w) => w.name).join(", ") : t("service.works_later")}
                    </span>
                  </summary>
                  <WorkPicker value={chosen} onChange={setChosen} />
                </details>
              ) : null}
            </>
          )}
          <div className="row halves">
            {places.length > 1 || !place ? (
              <Field label={t("service.location")}>
                <select
                  value={place?.id ?? ""}
                  disabled={record !== null}
                  onChange={(e) => { setLocationId(e.target.value); setPostId(null); }}
                >
                  {place ? null : <option value="">—</option>}
                  {places.map((l) => (
                    <option key={l.id} value={l.id}>
                      {l.name}
                    </option>
                  ))}
                </select>
              </Field>
            ) : null}
            {placePosts.length ? (
              <Field label={t("service.place")}>
                <select value={post} onChange={(e) => setPostId(e.target.value)}>
                  <option value="">{t("service.general_zone")}</option>
                  {placePosts.map((p) => (
                    <option key={p.id} value={p.id} disabled={takenPosts.has(p.id) && p.id !== post}>
                      {takenPosts.has(p.id) ? t("service.intake_post_taken", { name: p.name }) : p.name}
                    </option>
                  ))}
                </select>
              </Field>
            ) : null}
          </div>
          {here ? (
            <p className="alert warn">
              {t(here.state === "archived" ? "vehicles.already_archived" : "vehicles.already_here", { name: here.name })}{" "}
              <Link to={companyPath(company, `/vehicles/${here.card_id}`)}>{t("vehicles.already_here_open")}</Link>
            </p>
          ) : (
            <ErrorMessage error={accept.error} />
          )}
          <div className="actions">
            <button type="submit" disabled={!ready || accept.pending}>
              {t("service.accept")}
            </button>
          </div>
          <p className="muted small">{t("service.accept_hint")}</p>
        </>
      )}
    </form>
  );
}

/** The earlier visits of the vehicle: what it came with and what was done. */
function Visits({ vehicle, zone }: { vehicle: IntakeVehicle; zone: string }) {
  const { t, i18n } = useTranslation();
  const company = useCompany();
  if (vehicle.visits.length === 0) return <p className="muted small">{t("service.intake_no_visits")}</p>;
  return (
    <div>
      <div className="muted small">{t("service.intake_visits", { shown: vehicle.visits.length, total: vehicle.visits_count })}</div>
      <ul className="intake-visits">
        {vehicle.visits.map((v) => (
          <li key={v.id}>
            <Link to={companyPath(company, `/service/operations/${v.id}`)}>№ {v.number}</Link>{" "}
            <span className="muted">{formatMoment(v.at, zone, i18n.language)}</span> {v.reason}
            {v.works.length ? <span className="muted"> — {v.works.join(", ")}</span> : null}
          </li>
        ))}
      </ul>
    </div>
  );
}
