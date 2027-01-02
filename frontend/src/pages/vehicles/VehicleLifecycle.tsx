import { useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";

import { useApi } from "../../api/queries";
import { DocumentChecklist } from "./VehicleDocuments";
import type { Vehicle, VehicleRestriction } from "../../api/types";
import { useCommand } from "../../api/useCommand";
import { FilePreview } from "../../components/FilePreview";
import { MotionIcon } from "../../components/motion/MotionIcon";
import { Card, ErrorMessage, Field, Info, Modal } from "../../components/ui";
import { useCan, useCompany } from "../../layout/CompanyShell";
import { formatMoment, fromLocalInput, toLocalInput } from "../../time";
import { useLocations } from "../settings/LocationsPage";
import { NO_OWNER, OwnerCardPicker, ownerBody, type OwnerValue } from "./OwnerCardPicker";
import { MomentField } from "../../components/MomentField";

/** Block 12, part Б: the lifecycle of the vehicle card (ТЗ § 8.1.6, § 8.2.3–8.2.13, § 8.3, § 8.4.2,
 * § 8.7.5–8.7.6, § 8.8). */

export function useWhen() {
  const { i18n } = useTranslation();
  const company = useCompany();
  return (value: string | null | undefined) => formatMoment(value ?? null, company.timezone ?? "UTC", i18n.language);
}

function useRefresh(id: string) {
  const company = useCompany();
  const client = useQueryClient();
  return async () => {
    await client.invalidateQueries({ queryKey: ["vehicle", company.public_id, id] });
    await client.invalidateQueries({ queryKey: ["vehicles", company.public_id] });
  };
}

function useVehicleCommand(vehicle: Vehicle, action: string, method: "POST" | "PUT" = "POST") {
  const company = useCompany();
  return useCommand<Record<string, unknown>, { vehicle: Vehicle }>(
    `/c/${company.public_id}/vehicles/${vehicle.id}/${action}`,
    method,
  );
}

type Reasons = { system: string[]; company: { id: string; name: string }[]; contexts: string[] };

function reasonText(t: (key: string) => string, r: VehicleRestriction) {
  return r.custom_reason ? r.custom_reason.name : t(`vehicles.restriction_reason_${r.reason}`);
}

/** § 8.8: one manual restriction at a time with its reason, term and forbidden actions. Setting,
 * changing and lifting are three separate rights (§ 23.5.5). */
/** `bare` — a part of another block, with a small title: the restriction stands with what the
 * vehicle is used in (customer's remark of 24.11.2026). The explanation is under the «i». */
export function RestrictionCard({ vehicle, bare = false }: { vehicle: Vehicle; bare?: boolean }) {
  const { t } = useTranslation();
  const company = useCompany();
  const can = useCan();
  const when = useWhen();
  const current = vehicle.restriction ?? null;
  const [editing, setEditing] = useState(false);
  const lift = useCommand<Record<string, unknown>, unknown>(
    `/c/${company.public_id}/vehicles/${vehicle.id}/restrictions/${current?.id ?? ""}/lift`,
  );
  const refresh = useRefresh(vehicle.id);
  const [liftComment, setLiftComment] = useState("");
  if (vehicle.state !== "active" && !current) return null;
  const forbids = (r: VehicleRestriction) =>
    [
      r.forbid_rental_issue ? t("vehicles.restriction_forbid_rental_issue") : "",
      r.forbid_moves ? t("vehicles.restriction_forbid_moves") : "",
      ...r.forbidden_contexts.map((c) => t("vehicles.restriction_forbid_context", { context: t(`contexts.${c}`) })),
    ]
      .filter(Boolean)
      .join("; ");
  const Shell = bare ? "div" : Card;
  const Title = bare ? "h3" : "h2";
  return (
    <Shell>
      <Title style={{ display: "flex", alignItems: "center", gap: 6 }}>
        {t("vehicles.restriction_title")} <Info text={t("vehicles.restriction_hint")} />
      </Title>
      {current ? (
        <div className={current.state === "active" ? "alert warn" : "alert"}>
          <strong>{reasonText(t, current)}</strong>
          {current.comment ? ` — ${current.comment}` : ""}
          <div className="small">
            {t(`vehicles.restriction_state_${current.state}`)} · {when(current.starts_at)} —{" "}
            {current.ends_at ? when(current.ends_at) : t("vehicles.restriction_no_end")}
          </div>
          <div className="small">{forbids(current)}</div>
        </div>
      ) : (
        <p className="muted small">{t("vehicles.restriction_none")}</p>
      )}
      {editing ? (
        <RestrictionForm vehicle={vehicle} current={current} onDone={() => setEditing(false)} />
      ) : (
        <div className="row-actions" style={{ justifyContent: "flex-start" }}>
          {!current && can("vehicle.restriction.set") ? (
            <button type="button" className="secondary small-button" onClick={() => setEditing(true)}>
              {t("vehicles.restriction_set")}
            </button>
          ) : null}
          {current && can("vehicle.restriction.change") ? (
            <button type="button" className="secondary" onClick={() => setEditing(true)}>
              {t("vehicles.restriction_change")}
            </button>
          ) : null}
        </div>
      )}
      {current && can("vehicle.restriction.lift") && !editing ? (
        <div className="row">
          <Field label={t("vehicles.restriction_lift_comment")}>
            <input value={liftComment} onChange={(e) => setLiftComment(e.target.value)} />
          </Field>
          <div className="actions">
            <button
              type="button"
              className="secondary"
              disabled={lift.pending}
              onClick={async () => {
                if ((await lift.run({ expected_version: current.version, comment: liftComment })) !== null) {
                  setLiftComment("");
                  await refresh();
                }
              }}
            >
              {t("vehicles.restriction_lift")}
            </button>
          </div>
        </div>
      ) : null}
      <ErrorMessage error={lift.error} />
    </Shell>
  );
}

function RestrictionForm({
  vehicle,
  current,
  onDone,
}: {
  vehicle: Vehicle;
  current: VehicleRestriction | null;
  onDone: () => void;
}) {
  const { t } = useTranslation();
  const company = useCompany();
  const can = useCan();
  const refresh = useRefresh(vehicle.id);
  const zone = company.timezone ?? "UTC";
  const reasons = useApi<Reasons>(["restriction-reasons", company.public_id], `/c/${company.public_id}/vehicle-restriction-reasons`);
  const initialReason = current ? (current.custom_reason ? `custom:${current.custom_reason.id}` : current.reason) : "technical_fault";
  const [reason, setReason] = useState(initialReason);
  const [comment, setComment] = useState(current?.comment ?? "");
  const [startsAt, setStartsAt] = useState(current ? toLocalInput(new Date(current.starts_at), zone) : "");
  const [endsAt, setEndsAt] = useState(current?.ends_at ? toLocalInput(new Date(current.ends_at), zone) : "");
  const [rental, setRental] = useState(current?.forbid_rental_issue ?? true);
  const [moves, setMoves] = useState(current?.forbid_moves ?? false);
  const [contexts, setContexts] = useState<string[]>(current?.forbidden_contexts ?? []);
  const [newReason, setNewReason] = useState("");
  const create = useVehicleCommand(vehicle, "restrictions");
  const change = useCommand<Record<string, unknown>, unknown>(
    `/c/${company.public_id}/vehicles/${vehicle.id}/restrictions/${current?.id ?? ""}`,
    "PUT",
  );
  const addReason = useCommand<{ name: string }, Reasons>(`/c/${company.public_id}/vehicle-restriction-reasons`);
  const client = useQueryClient();

  async function submit(event: FormEvent) {
    event.preventDefault();
    const custom = reason.startsWith("custom:");
    const body: Record<string, unknown> = {
      reason: custom ? "custom" : reason,
      custom_reason_id: custom ? reason.slice(7) : null,
      comment,
      starts_at: startsAt ? fromLocalInput(startsAt, zone) : null,
      ends_at: endsAt ? fromLocalInput(endsAt, zone) : null,
      forbid_rental_issue: rental,
      forbid_moves: moves,
      forbidden_contexts: contexts,
    };
    const result = current ? await change.run({ ...body, expected_version: current.version }) : await create.run(body);
    if (result !== null) {
      await refresh();
      onDone();
    }
  }

  return (
    <form onSubmit={submit}>
      <div className="row">
        <Field label={t("vehicles.restriction_reason")}>
          <select value={reason} onChange={(e) => setReason(e.target.value)}>
            {(reasons.data?.system ?? []).map((r) => (
              <option key={r} value={r}>
                {t(`vehicles.restriction_reason_${r}`)}
              </option>
            ))}
            {(reasons.data?.company ?? []).map((r) => (
              <option key={r.id} value={`custom:${r.id}`}>
                {r.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label={t("vehicles.restriction_comment")}>
          <input value={comment} onChange={(e) => setComment(e.target.value)} />
        </Field>
        <Field label={t("vehicles.restriction_starts_at")} hint={t("vehicles.restriction_starts_hint")}>
          <MomentField value={startsAt} onChange={setStartsAt} />
        </Field>
        <Field label={t("vehicles.restriction_ends_at")} hint={t("vehicles.restriction_ends_hint")}>
          <MomentField value={endsAt} onChange={setEndsAt} />
        </Field>
      </div>
      <fieldset>
        <legend>{t("vehicles.restriction_forbidden")}</legend>
        <label style={{ marginRight: 16 }}>
          <input type="checkbox" checked={rental} onChange={(e) => setRental(e.target.checked)} />{" "}
          {t("vehicles.restriction_forbid_rental_issue")}
        </label>
        <label style={{ marginRight: 16 }}>
          <input type="checkbox" checked={moves} onChange={(e) => setMoves(e.target.checked)} />{" "}
          {t("vehicles.restriction_forbid_moves")}
        </label>
        {(reasons.data?.contexts ?? []).map((c) => (
          <label key={c} style={{ marginRight: 16 }}>
            <input
              type="checkbox"
              checked={contexts.includes(c)}
              onChange={(e) => setContexts(e.target.checked ? [...contexts, c] : contexts.filter((x) => x !== c))}
            />{" "}
            {t("vehicles.restriction_forbid_context", { context: t(`contexts.${c}`) })}
          </label>
        ))}
      </fieldset>
      {can("vehicle.restriction.set") ? (
        <div className="row">
          <Field label={t("vehicles.restriction_new_reason")}>
            <input value={newReason} onChange={(e) => setNewReason(e.target.value)} />
          </Field>
          <div className="actions">
            <button
              type="button"
              className="secondary"
              disabled={!newReason.trim() || addReason.pending}
              onClick={async () => {
                if ((await addReason.run({ name: newReason })) !== null) {
                  setNewReason("");
                  await client.invalidateQueries({ queryKey: ["restriction-reasons", company.public_id] });
                }
              }}
            >
              {t("vehicles.restriction_add_reason")}
            </button>
          </div>
        </div>
      ) : null}
      <ErrorMessage error={create.error ?? change.error ?? addReason.error} />
      <div className="actions">
        <button type="submit" disabled={create.pending || change.pending}>
          {t("common.save")}
        </button>
        <button type="button" className="secondary" onClick={onDone}>
          {t("common.cancel")}
        </button>
      </div>
    </form>
  );
}

type UnitPreview = {
  from_unit: string;
  to_unit: string;
  method: string;
  factor: string;
  changes: Record<string, { what: string; field: string; before: unknown; after: unknown }[]>;
};

/** § 8.2.10, § 8.2.13: the accumulated mileage, the replacements of the odometer and the change of
 * its unit with an explicit method, shown before it is confirmed. */
export function OdometerCard({ vehicle }: { vehicle: Vehicle }) {
  const { t } = useTranslation();
  const company = useCompany();
  const can = useCan();
  const when = useWhen();
  const refresh = useRefresh(vehicle.id);
  const target = vehicle.odometer_unit === "km" ? "mi" : "km";
  const [method, setMethod] = useState("");
  const [reason, setReason] = useState("");
  // The change of the unit opens by a button: the card only shows until then (decision of
  // 11.11.2026).
  const [changing, setChanging] = useState(false);
  const change = useVehicleCommand(vehicle, "odometer-unit");
  const preview = useApi<{ preview: UnitPreview }>(
    ["odometer-unit", company.public_id, vehicle.id, method, vehicle.version],
    `/c/${company.public_id}/vehicles/${vehicle.id}/odometer-unit/preview?to_unit=${target}&method=${method}`,
    Boolean(method) && can("vehicle.odometer_unit"),
  );
  const unit = (u: string) => t(`vehicles.unit_${u}`);
  const replacements = vehicle.odometer_replacements ?? [];
  const history = vehicle.odometer_unit_history ?? [];
  const sample = preview.data?.preview.changes.vehicle?.slice(0, 3) ?? [];
  const count = preview.data ? Object.values(preview.data.preview.changes).reduce((n, list) => n + list.length, 0) : 0;
  return (
    <Card>
      {/* The explanation stands under the «i», and the button names the unit it changes to
          (customer's remark of 24.11.2026). */}
      <h2 style={{ display: "flex", alignItems: "center", gap: 6 }}>
        {t("vehicles.odometer_title")} <Info text={t("vehicles.replacement_where")} />
      </h2>
      <p>
        {t("vehicles.odometer")}:{" "}
        {vehicle.odometer ? `${Number(vehicle.odometer.value)} ${unit(vehicle.odometer.unit)}` : "—"}
        {vehicle.odometer?.accumulated && vehicle.odometer.accumulated !== vehicle.odometer.value ? (
          <> · {t("vehicles.odometer_accumulated", { value: Number(vehicle.odometer.accumulated), unit: unit(vehicle.odometer.unit) })}</>
        ) : null}
      </p>
      {replacements.length ? (
        <>
          <h3>{t("vehicles.replacements_title")}</h3>
          <ul className="plain">
            {replacements.map((r) => (
              <li key={r.id} className="small">
                {when(r.replaced_at)} · {t("vehicles.replacement_line", {
                  old: Number(r.old_final),
                  start: Number(r.new_start),
                  accumulated: Number(r.accumulated),
                  unit: unit(r.unit),
                })}
              </li>
            ))}
          </ul>
        </>
      ) : null}
      {can("vehicle.odometer_unit") && vehicle.state === "active" && !changing ? (
        <div className="row-actions" style={{ justifyContent: "flex-start" }}>
          <button type="button" className="secondary small-button" onClick={() => setChanging(true)}>
            {t(`vehicles.unit_change_to_${target}`)}
          </button>
        </div>
      ) : null}
      {can("vehicle.odometer_unit") && vehicle.state === "active" && changing ? (
        <>
          <h3>{t("vehicles.unit_change_title", { from: unit(vehicle.odometer_unit), to: unit(target) })}</h3>
          <div className="row">
            <Field label={t("vehicles.unit_change_method")}>
              <select value={method} onChange={(e) => setMethod(e.target.value)}>
                <option value="">—</option>
                <option value="relabel">{t("vehicles.unit_method_relabel")}</option>
                <option value="convert">{t("vehicles.unit_method_convert")}</option>
              </select>
            </Field>
            <Field label={t("vehicles.unit_change_reason")}>
              <input value={reason} onChange={(e) => setReason(e.target.value)} />
            </Field>
          </div>
          {method ? <p className="muted small">{t(`vehicles.unit_method_${method}_hint`)}</p> : null}
          {preview.data ? (
            <div className="small">
              <p>{t("vehicles.unit_change_preview", { count })}</p>
              <ul className="plain">
                {sample.map((c, i) => (
                  <li key={i}>
                    {String(c.before)} → {String(c.after)}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          <ErrorMessage error={change.error ?? (preview.error as never)} />
          <div className="actions">
            <button
              type="button"
              disabled={!method || change.pending || !preview.data}
              onClick={async () => {
                if ((await change.run({ to_unit: target, method, reason, expected_version: vehicle.version })) !== null) {
                  setMethod("");
                  setReason("");
                  setChanging(false);
                  await refresh();
                }
              }}
            >
              {t("vehicles.unit_change_button")}
            </button>
            <button type="button" className="secondary" onClick={() => setChanging(false)}>
              {t("common.cancel")}
            </button>
          </div>
        </>
      ) : null}
      {history.length ? (
        <ul className="plain small">
          {history.map((h) => (
            <li key={h.id}>
              {when(h.changed_at)} · {unit(h.from_unit)} → {unit(h.to_unit)} · {t(`vehicles.unit_method_${h.method}`)}
              {h.reason ? ` · ${h.reason}` : ""}
            </li>
          ))}
        </ul>
      ) : null}
    </Card>
  );
}

/** § 8.3.17: the window that ends the management of one vehicle. It stands in the card of the
 * vehicle and in the card of the investor, on the tab of his vehicles (customer's decision of
 * 27.11.2026). */
export function EndManagementModal({
  vehicle,
  onClose,
  onDone,
}: {
  vehicle: Vehicle;
  onClose: () => void;
  onDone: () => void;
}) {
  const { t } = useTranslation();
  const refresh = useRefresh(vehicle.id);
  const [reason, setReason] = useState("");
  // Copies of the company's documents the owner gets at the end of the management.
  const [passed, setPassed] = useState<string[]>([]);
  // What the owner already has a copy of is not offered again (customer's decision of 28.11.2026).
  const passable = (vehicle.card_documents ?? []).filter(
    (d) => d.state === "active" && !(vehicle.documents_with_owner ?? []).includes(d.id),
  );
  const end = useVehicleCommand(vehicle, "end-management");
  const company = useCompany();
  // The owner — an investor — becomes a client. With clients alike him one of them, and only of
  // them, or a new card is chosen; nothing is chosen beforehand (customer's decisions of
  // 27.11.2026).
  const alike = useApi<{ busy: boolean; clients: { id: string; name: string; kind: string; matched: string[] }[] }>(
    ["vehicle-end-clients", company.public_id, vehicle.id, vehicle.version],
    `/c/${company.public_id}/vehicles/${vehicle.id}/end-management`,
  );
  const clients = alike.data?.clients ?? [];
  const [client, setClient] = useState("");
  const submit = async () => {
    // The vehicle becomes a client one and the card stays (customer's decision of 23.11.2026).
    const body = {
      then: "client",
      document_ids: passed,
      reason,
      expected_version: vehicle.version,
      owner_client: client,
    };
    if ((await end.run(body)) !== null) {
      await refresh();
      onDone();
    }
  };
  return (
    <Modal title={t("vehicles.end_management_button")} onClose={onClose}>
      <Field label={t("vehicles.lifecycle_reason")}>
        <input value={reason} onChange={(e) => setReason(e.target.value)} />
      </Field>
      {/* Operations to finish first are told only when there are such; while they are, what
          comes after the end is of no use yet (customer's decision of 04.12.2026). */}
      {alike.data?.busy ? (
        <div className="alert warn with-icon small" data-testid="end-busy">
          <MotionIcon name="alert" size={18} autoplay />
          <span>{t("vehicles.end_management_busy")}</span>
        </div>
      ) : alike.data ? (
        <p className="muted small">{t("vehicles.end_management_hint")}</p>
      ) : null}
      {passable.length ? (
        vehicle.documents_recipient ? (
          <>
            <h3>{t("vehicles.documents_pass_owner")}</h3>
            <p className="muted small">{t("vehicles.documents_pass_owner_hint")}</p>
            <DocumentChecklist items={passable} chosen={passed} onChange={setPassed} />
          </>
        ) : (
          <p className="muted small">{t("vehicles.documents_pass_nobody")}</p>
        )
      ) : null}
      {clients.length ? (
        <div data-testid="end-clients">
          <h3>
            {t("vehicles.end_clients_title")} <Info text={t("vehicles.end_clients_hint")} />
          </h3>
          {clients.map((c) => (
            <label key={c.id} className="check">
              <input type="radio" name="owner-client" checked={client === c.id} onChange={() => setClient(c.id)} />
              <span>
                {c.name}{" "}
                <span className="muted small">({c.matched.map((m) => t(`clients.matched_${m}`)).join(", ")})</span>
              </span>
            </label>
          ))}
          <label className="check">
            <input type="radio" name="owner-client" checked={client === "new"} onChange={() => setClient("new")} />
            <span>{t("vehicles.end_clients_new")}</span>
          </label>
        </div>
      ) : null}
      <ErrorMessage error={end.error} />
      <div className="actions">
        <button
          type="button"
          disabled={!reason.trim() || end.pending || !alike.data || (clients.length > 0 && !client)}
          onClick={() => void submit()}
        >
          {t("vehicles.end_management_button")}
        </button>
      </div>
    </Modal>
  );
}

/** § 8.1.6, § 8.3.17, § 8.7.5–8.7.6: the relation, the end of the management, the archive and
 * the restore of the earlier card. */
/** The restriction of a vehicle in a window over the list of the garage: set, changed and lifted
 * without opening the card (customer's decision of 07.12.2026). */
export function RestrictionModal({ vehicle, onClose }: { vehicle: Vehicle; onClose: () => void }) {
  return (
    <Modal title={vehicle.name} onClose={onClose} roomy>
      <RestrictionCard vehicle={vehicle} bare />
    </Modal>
  );
}

/** A card created by mistake goes to the archive in one action — only while nothing was ever
 * done with the vehicle, and only for those who have the right (customer's decision of
 * 07.12.2026). The window asks the reason. */
export function MistakeModal({ vehicle, onClose }: { vehicle: Vehicle; onClose: () => void }) {
  const { t } = useTranslation();
  const refresh = useRefresh(vehicle.id);
  const mistake = useVehicleCommand(vehicle, "mistake");
  const [reason, setReason] = useState("");
  return (
    <Modal title={`${t("vehicles.mistake_button")}: ${vehicle.name}`} onClose={onClose}>
      <Field label={t("vehicles.lifecycle_reason")}>
        <input value={reason} onChange={(e) => setReason(e.target.value)} />
      </Field>
      <p className="muted small">{t("vehicles.mistake_hint")}</p>
      <ErrorMessage error={mistake.error} />
      <div className="actions">
        <button
          type="button"
          disabled={!reason.trim() || mistake.pending}
          onClick={async () => {
            if ((await mistake.run({ reason, expected_version: vehicle.version })) !== null) {
              await refresh();
              onClose();
            }
          }}
        >
          {t("vehicles.archive_confirm")}
        </button>
      </div>
    </Modal>
  );
}

/** The same in the settings of the card: a small button, shown only while it may be pressed. */
export function MistakeCard({ vehicle }: { vehicle: Vehicle }) {
  const { t } = useTranslation();
  const can = useCan();
  const [asking, setAsking] = useState(false);
  if (vehicle.state !== "active" || !vehicle.untouched || !can("vehicle.mistake")) return null;
  return (
    <Card>
      <div className="row-actions" style={{ justifyContent: "flex-start" }}>
        <button type="button" className="secondary small-button" onClick={() => setAsking(true)}>
          {t("vehicles.mistake_button")}
        </button>
      </div>
      {asking ? <MistakeModal vehicle={vehicle} onClose={() => setAsking(false)} /> : null}
    </Card>
  );
}

export function RelationCard({ vehicle }: { vehicle: Vehicle }) {
  const { t } = useTranslation();
  const can = useCan();
  const refresh = useRefresh(vehicle.id);
  const locations = useLocations();
  const [reason, setReason] = useState("");
  const [location, setLocation] = useState(vehicle.location_id ?? "");
  const archive = useVehicleCommand(vehicle, "archive");
  const take = useVehicleCommand(vehicle, "take-into-management");
  // The owner — an investor — is named when the vehicle is taken into the management
  // (customer's decisions of 26.11.2026).
  const [taken, setTaken] = useState<OwnerValue>({ ...NO_OWNER, party: "person" });
  const restore = useVehicleCommand(vehicle, "restore");
  // A sold vehicle whose buyer confirmed the ownership is taken into the management from him
  // (customer's decision of 09.12.2026).
  const takeSold = useVehicleCommand(vehicle, "take-sold-into-management");
  const sold = vehicle.relation === "own" && vehicle.sale_offer?.state === "accepted";
  const active = (locations.data?.locations ?? []).filter((l) => l.state !== "deactivated");
  const archived = vehicle.state === "archived";
  const [action, setAction] = useState<"" | "end" | "take" | "take-sold" | "delete" | "archive" | "restore">("");
  const open = (next: typeof action) => {
    setReason("");
    setAction(next);
  };
  const close = () => setAction("");
  // What became of the card after the management was ended: told at once, so that the card is
  // not looked for where it was (customer's remark of 26.11.2026).
  const [ended, setEnded] = useState<"" | "client">("");
  const run = async (command: ReturnType<typeof useVehicleCommand>, body: Record<string, unknown>) => {
    if ((await command.run({ ...body, reason, expected_version: vehicle.version })) !== null) {
      setReason("");
      setAction("");
      setEnded("");
      await refresh();
    }
  };
  const mayArchive = can("vehicle.archive");
  const mayRelation = can("vehicle.relation");
  if (vehicle.state === "merged" || (!mayArchive && !mayRelation)) return null;
  if (!archived && vehicle.relation === "own") return null;
  const locationField = (
    <Field label={t("vehicles.location")}>
      <select value={location} onChange={(e) => setLocation(e.target.value)}>
        <option value="">—</option>
        {active.map((l) => (
          <option key={l.id} value={l.id}>
            {l.name}
          </option>
        ))}
      </select>
    </Field>
  );
  const reasonField = (
    <Field label={t("vehicles.lifecycle_reason")}>
      <input value={reason} onChange={(e) => setReason(e.target.value)} />
    </Field>
  );
  return (
    // No block and no name around the buttons: each says what it does (customer's remark of
    // 02.01.2027); they stand in the line of the actions with the card.
    <>
      {ended ? (
        <p className="alert ok small" data-testid="management-ended">
          {t("vehicles.ended_now_client")}
          {vehicle.owner?.client ? ` ${t("vehicles.ended_owner_client", { name: vehicle.owner.client.name })}` : ""}
        </p>
      ) : null}
      {archived ? (
        <>
          {/* A card is restored as what it was archived from, with no choice (customer's
              decision of 24.11.2026). */}
          <div className="row-actions" style={{ justifyContent: "flex-start" }}>
            <button type="button" className="secondary small-button" disabled={!mayArchive} onClick={() => open("restore")}>
              {t("vehicles.restore_button")}
            </button>
            {sold && mayRelation ? (
              <button type="button" className="secondary small-button" onClick={() => open("take-sold")}>
                {t("vehicles.take_into_management_button")}
              </button>
            ) : null}
          </div>
          {action === "take-sold" ? (
            <Modal centered title={t("vehicles.take_into_management_button")} onClose={close}>
              <p className="muted small">{t("vehicles.take_sold_hint")}</p>
              {locationField}
              {reasonField}
              <ErrorMessage error={takeSold.error} />
              <div className="actions">
                {/* The buyer's card of an investor lies in the archive: it is offered to bring
                    it back, not refused (customer's decision of 09.12.2026). */}
                {takeSold.error?.code === "INVESTOR_ARCHIVED" ? (
                  <button
                    type="button"
                    data-testid="restore-investor"
                    disabled={!reason.trim() || !location || takeSold.pending}
                    onClick={() => void run(takeSold, { location_id: location, restore_investor: true })}
                  >
                    {t("vehicles.take_sold_restore_investor")}
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={!reason.trim() || !location || takeSold.pending}
                    onClick={() => void run(takeSold, { location_id: location })}
                  >
                    {t("vehicles.take_into_management_button")}
                  </button>
                )}
              </div>
            </Modal>
          ) : null}
          {action === "restore" ? (
            <Modal title={t("vehicles.restore_title")} onClose={close}>
              <p className="muted small">
                {t("vehicles.restore_as", { relation: t(`vehicles.relation_${vehicle.relation}`) })}
              </p>
              {vehicle.relation === "client" ? null : locationField}
              {reasonField}
              <ErrorMessage error={restore.error} />
              <div className="actions">
                <button
                  type="button"
                  disabled={!reason.trim() || (vehicle.relation !== "client" && !location) || restore.pending}
                  onClick={() =>
                    void run(restore, {
                      relation: vehicle.relation,
                      location_id: vehicle.relation === "client" ? null : location,
                      owner_kind: vehicle.relation === "own" ? undefined : "none",
                    })
                  }
                >
                  {t("vehicles.restore_button")}
                </button>
              </div>
            </Modal>
          ) : null}
        </>
      ) : (
        <>
          {/* Every action has its own small button and asks what it needs in its own window
              (customer's remark of 23.11.2026). */}
          <div className="row-actions" style={{ justifyContent: "flex-start" }}>
            {vehicle.relation === "managed" && mayRelation ? (
              <button type="button" className="secondary small-button" onClick={() => open("end")}>
                {t("vehicles.end_management_button")}
              </button>
            ) : null}
            {vehicle.relation === "client" && mayRelation ? (
              <button type="button" className="secondary small-button" onClick={() => open("take")}>
                {t("vehicles.take_into_management_button")}
              </button>
            ) : null}
            {vehicle.relation === "client" && mayArchive ? (
              <button type="button" className="secondary small-button" onClick={() => open("delete")}>
                {t("vehicles.delete_button")}
              </button>
            ) : null}
          </div>
          {action === "delete" ? (
            <Modal title={t("vehicles.delete_button")} onClose={close}>
              <p>{t("vehicles.delete_is_archive")}</p>
              <div className="actions">
                <button type="button" onClick={() => open("archive")}>
                  {t("vehicles.delete_ok")}
                </button>
              </div>
            </Modal>
          ) : null}
          {action === "archive" ? (
            <Modal title={t("vehicles.archive_title")} onClose={close}>
              {reasonField}
              <p className="muted small">{t("vehicles.archive_hint")}</p>
              <ErrorMessage error={archive.error} />
              <div className="actions">
                <button type="button" disabled={!reason.trim() || archive.pending} onClick={() => void run(archive, {})}>
                  {t("vehicles.archive_confirm")}
                </button>
              </div>
            </Modal>
          ) : null}
          {action === "take" ? (
            <Modal title={t("vehicles.take_into_management_button")} onClose={close}>
              {locationField}
              <OwnerCardPicker relation="managed" required value={taken} set={(change) => setTaken({ ...taken, ...change })} />
              {reasonField}
              <ErrorMessage error={take.error} />
              <div className="actions">
                <button
                  type="button"
                  disabled={
                    !reason.trim() ||
                    !location ||
                    take.pending ||
                    // An investor is chosen from the list or a new one is being entered.
                    !(taken.card_id || taken.last_name.trim() || taken.company_name.trim())
                  }
                  onClick={() => void run(take, { location_id: location, ...ownerBody("managed", taken) })}
                >
                  {t("vehicles.take_into_management_button")}
                </button>
              </div>
            </Modal>
          ) : null}
          {action === "end" ? (
            <EndManagementModal
              vehicle={vehicle}
              onClose={close}
              onDone={() => {
                setAction("");
                setEnded("client");
              }}
            />
          ) : null}
        </>
      )}
    </>
  );
}

/** § 8.4.2: a write-off or a disposal of an own vehicle only from the warehouse, with its right. */
export function DisposeCard({ vehicle }: { vehicle: Vehicle }) {
  const { t } = useTranslation();
  const can = useCan();
  const refresh = useRefresh(vehicle.id);
  const [kind, setKind] = useState("write_off");
  const [reason, setReason] = useState("");
  const dispose = useVehicleCommand(vehicle, "dispose");
  if (!can("vehicle.dispose") || vehicle.storage === null || vehicle.state !== "active") return null;
  return (
    <Card title={t("vehicles.dispose_title")}>
      <p className="muted small">{t("vehicles.dispose_hint")}</p>
      <div className="row">
        <Field label={t("vehicles.dispose_kind")}>
          <select value={kind} onChange={(e) => setKind(e.target.value)}>
            <option value="write_off">{t("vehicles.dispose_write_off")}</option>
            <option value="disposal">{t("vehicles.dispose_disposal")}</option>
          </select>
        </Field>
        <Field label={t("vehicles.lifecycle_reason")}>
          <input value={reason} onChange={(e) => setReason(e.target.value)} />
        </Field>
      </div>
      <ErrorMessage error={dispose.error} />
      <div className="actions">
        <button
          type="button"
          disabled={!reason.trim() || dispose.pending}
          onClick={async () => {
            if ((await dispose.run({ kind, reason, expected_version: vehicle.version })) !== null) await refresh();
          }}
        >
          {t("vehicles.dispose_button")}
        </button>
      </div>
    </Card>
  );
}

/** After a sale the buyer confirms the ownership himself (customer's decision of 09.12.2026): the
 * seller sees the state of the request; until the confirmation the sale can be cancelled. */
export function SaleOfferCard({ vehicle }: { vehicle: Vehicle }) {
  const { t } = useTranslation();
  const when = useWhen();
  const offer = vehicle.sale_offer;
  if (!offer) return null;
  return (
    <Card title={t("vehicles.sale_offer_title")}>
      <p data-testid="sale-offer-state">
        <span className="badge">{t(`vehicles.sale_offer_state_${offer.state}`)}</span>
        {offer.answered_at ? ` · ${when(offer.answered_at)}` : ""}
        {offer.answer_comment ? ` · ${offer.answer_comment}` : ""}
      </p>
      {offer.state === "open" && !offer.linked ? <p className="muted small">{t("vehicles.sale_offer_unlinked")}</p> : null}
      {offer.state === "open" || offer.state === "declined" ? (
        <p className="muted small">{t("vehicles.sale_offer_cancel_hint")}</p>
      ) : null}
      {/* That the vehicle passed by a mistake is said here, where the buyer's confirmation
          stands — not in a block of its own (customer's decision of 02.01.2027). */}
      <ReversalPart vehicle={vehicle} />
    </Card>
  );
}

/** § 8.3.9: after a sale to a person the seller asks the new owner to confirm a wrong transfer.
 * A block of its own only when there is no buyer's confirmation to stand in. */
export function ReversalCard({ vehicle }: { vehicle: Vehicle }) {
  const { t } = useTranslation();
  if (vehicle.sale_offer) return null;
  if (!vehicle.sold_to_profile && !(vehicle.transfer_reversals ?? []).length) return null;
  return (
    <Card title={t("vehicles.reversal_title")}>
      <ReversalPart vehicle={vehicle} />
    </Card>
  );
}

/** The requests sent already and a small button that sends one more: the reason is asked in a
 * window, the explanation stands under «i» (customer's decision of 02.01.2027). */
function ReversalPart({ vehicle }: { vehicle: Vehicle }) {
  const { t } = useTranslation();
  const can = useCan();
  const when = useWhen();
  const refresh = useRefresh(vehicle.id);
  const [reason, setReason] = useState("");
  const [asking, setAsking] = useState(false);
  const ask = useVehicleCommand(vehicle, "transfer-reversal");
  const items = vehicle.transfer_reversals ?? [];
  const open = items.some((r) => r.state === "open");
  const may = Boolean(vehicle.sold_to_profile) && !open && can("vehicle.ownership_reversal");
  if (!may && !items.length) return null;
  return (
    <>
      {items.length ? (
        <ul className="plain small">
          {items.map((r) => (
            <li key={r.id}>
              {when(r.created_at)} · {r.reason} · <span className="badge">{t(`vehicles.reversal_state_${r.state}`)}</span>
              {r.answer_comment ? ` · ${r.answer_comment}` : ""}
            </li>
          ))}
        </ul>
      ) : null}
      {may ? (
        <div className="row-actions" style={{ justifyContent: "flex-start" }}>
          <button type="button" className="secondary small-button" onClick={() => setAsking(true)}>
            {t("vehicles.reversal_open")}
          </button>
          <Info text={t("vehicles.reversal_hint")} />
        </div>
      ) : null}
      {asking ? (
        <Modal title={t("vehicles.reversal_title")} onClose={() => setAsking(false)}>
          <Field label={t("vehicles.lifecycle_reason")}>
            <input autoFocus value={reason} onChange={(e) => setReason(e.target.value)} />
          </Field>
          <ErrorMessage error={ask.error} />
          <div className="actions">
            <button
              type="button"
              disabled={!reason.trim() || ask.pending}
              onClick={async () => {
                if ((await ask.run({ reason })) !== null) {
                  setReason("");
                  setAsking(false);
                  await refresh();
                }
              }}
            >
              {t("vehicles.reversal_button")}
            </button>
          </div>
        </Modal>
      ) : null}
    </>
  );
}

/** § 8.3.7, § 8.3.15: the categories passed to the owner of a managed vehicle. */
export function DisclosureCard({ vehicle }: { vehicle: Vehicle }) {
  const { t } = useTranslation();
  const can = useCan();
  const when = useWhen();
  const refresh = useRefresh(vehicle.id);
  const data = vehicle.disclosure;
  const [chosen, setChosen] = useState<string[] | null>(null);
  const save = useVehicleCommand(vehicle, "disclosure", "PUT");
  if (!data) return null;
  const current = chosen ?? data.categories;
  const editable = can("vehicle.disclosure") && vehicle.state === "active";
  return (
    // The explanation is under «i»; when the management is confirmed, it is told in the block of
    // the owner's confirmation beside — not here again (customer's remark of 26.11.2026).
    <section className="card" data-testid="disclosure-card">
      <h2>
        {t("vehicles.disclosure_title")} <Info text={t("vehicles.disclosure_hint")} />
      </h2>
      {data.confirmed_since ? null : <p className="small">{t("vehicles.disclosure_not_confirmed")}</p>}
      {data.all.map((c) => (
        <label key={c} style={{ display: "block" }}>
          <input
            type="checkbox"
            disabled={!editable}
            checked={current.includes(c)}
            onChange={(e) => setChosen(e.target.checked ? [...current, c] : current.filter((x) => x !== c))}
          />{" "}
          {t(`vehicles.disclosure_${c}`)}
        </label>
      ))}
      <ErrorMessage error={save.error} />
      {editable ? (
        <div className="actions">
          <button
            type="button"
            className="small"
            disabled={chosen === null || save.pending}
            onClick={async () => {
              if ((await save.run({ categories: current })) !== null) {
                setChosen(null);
                await refresh();
              }
            }}
          >
            {t("common.save")}
          </button>
        </div>
      ) : null}
      {data.history.length > 1 ? (
        <ul className="plain small">
          {data.history.map((h, i) => (
            <li key={i}>
              {when(h.effective_from)} · {h.categories.map((c) => t(`vehicles.disclosure_${c}`)).join(", ") || "—"}
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}

/** § 8.2.3, § 8.2.7: the global documents the company may read and its own copies, marked as
 * given by the company and not confirmed by the owner. */
export function GlobalDocumentsCard({ vehicle }: { vehicle: Vehicle }) {
  const { t } = useTranslation();
  const company = useCompany();
  const data = vehicle.global_documents;
  if (!data) return null;
  return (
    <Card title={t("vehicles.global_documents_title")}>
      <p className="muted small">
        {data.access ? t(`vehicles.global_documents_access_${data.access}`) : t("vehicles.global_documents_no_access")}
      </p>
      {data.documents.map((d) => (
        <div key={d.id} style={{ marginBottom: 8 }}>
          <strong>{t(`vehicles.document_type_${d.doc_type}`)}</strong>
          {d.title ? ` · ${d.title}` : ""}
          <ul className="plain small">
            {d.versions.map((v) => (
              <li key={v.id}>
                v{v.number} · {v.details || "—"}
                {v.valid_until ? ` · ${t("vehicles.document_valid_until", { date: v.valid_until })}` : ""}
                {v.source === "company_copy" ? ` · ${t("vehicles.document_from_copy")}` : ""}
                {v.has_file ? (
                  <>
                    {" "}
                    ·{" "}
                    <FilePreview
                      path={`/c/${company.public_id}/vehicles/${vehicle.id}/global-documents/versions/${v.id}/file`}
                      name={d.name || d.title || t("vehicles.document_file")}
                    />
                  </>
                ) : null}
              </li>
            ))}
          </ul>
        </div>
      ))}
      {data.copies.length ? (
        <>
          <h3>{t("vehicles.company_copies_title")}</h3>
          <ul className="plain small">
            {data.copies.map((c) => (
              <li key={c.version_id}>
                {c.title} v{c.number} ·{" "}
                <span className="badge warn">
                  {c.owner_decision ? t(`vehicles.copy_decision_${c.owner_decision}`) : t("vehicles.copy_unconfirmed")}
                </span>
              </li>
            ))}
          </ul>
        </>
      ) : null}
    </Card>
  );
}

/** The owner's documents the company may read, as a short list: the type, the details, the date
 * of issue and the end of the term of the current version (§ 8.2.3). */
export function GlobalDocumentsList({ vehicle }: { vehicle: Vehicle }) {
  const { t } = useTranslation();
  const company = useCompany();
  const documents = vehicle.global_documents?.documents ?? [];
  if (documents.length === 0) return null;
  return (
    <ul className="plain document-summary">
      {documents.map((d) => {
        const v = d.versions[0];
        return (
          <li key={d.id}>
            <strong>{t(`vehicles.document_type_${d.doc_type}`)}</strong>
            <span className="muted small">
              {d.title ? ` · ${d.title}` : ""}
              {v?.details ? ` · ${v.details}` : ""}
              {v?.issued_on ? ` · ${t("documents.from_date", { date: v.issued_on })}` : ""}
              {v?.valid_until ? ` · ${t("documents.until_date", { date: v.valid_until })}` : ""}
            </span>
            {v?.has_file ? (
              <>
                {" "}
                <FilePreview
                  path={`/c/${company.public_id}/vehicles/${vehicle.id}/global-documents/versions/${v.id}/file`}
                  name={d.name || d.title || t("vehicles.document_file")}
                />
              </>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}

/** § 8.2.6, § 8.2.11, § 8.7.6: periods of the company's work, owners and plates. */
export function HistoryCard({ vehicle }: { vehicle: Vehicle }) {
  const { t } = useTranslation();
  const when = useWhen();
  const company = useCompany();
  const periods = vehicle.periods ?? [];
  const confirmed = vehicle.owners_history ?? [];
  const plates = vehicle.plates_history ?? [];
  // Who owned the vehicle is shown to its owner only; of a vehicle of a client or under
  // management the company sees its own time with it (customer's decision of 02.01.2027).
  const ownerSide = vehicle.relation === "own";
  // With no confirmed record of the ownership the company itself stands as the owner of its own
  // vehicle, for the time the vehicle worked as its own (customer's decision of 02.01.2027).
  const owners: typeof confirmed =
    confirmed.length || !ownerSide
      ? confirmed
      : periods
          .filter((p) => p.relation === "own")
          .map((p) => ({
            owner: "this_company" as const,
            name: company.display_name,
            started_at: p.started_at,
            ended_at: p.ended_at ?? null,
            started_approx: false,
            ended_approx: false,
            basis: "",
            reversed: false,
          }));
  type Span = { from: string; to: string | null };
  const overlap = (a: Span, b: Span) => (a.to === null || b.from < a.to) && (b.to === null || a.from < b.to);
  const spanOfOwner = (o: (typeof owners)[number]): Span => ({ from: o.started_at, to: o.ended_at ?? null });
  const spanOfPlate = (p: (typeof plates)[number]): Span => ({ from: p.valid_from, to: p.valid_to ?? null });
  const platesOf = (o: (typeof owners)[number]) => plates.filter((p) => overlap(spanOfOwner(o), spanOfPlate(p)));
  // A plate of no owner's time.
  const loose = plates.filter((p) => !owners.some((o) => overlap(spanOfOwner(o), spanOfPlate(p))));
  const plateLine = (p: (typeof plates)[number]) =>
    // No word before the number: under the owners it is clear what it is (customer's remark).
    `${[p.number, p.country, p.region].filter(Boolean).join(" ")} · ${when(p.valid_from)} — ${
      p.valid_to ? when(p.valid_to) : t("vehicles.period_now")
    }`;
  return (
    <Card>
      {vehicle.archive ? (
        <div className="alert">{t("vehicles.archived_banner", { at: when(vehicle.archive.at), reason: vehicle.archive.reason })}</div>
      ) : null}
      {vehicle.disposal ? (
        <div className="alert">{t(`vehicles.dispose_${vehicle.disposal.kind}`)} · {vehicle.disposal.reason}</div>
      ) : null}
      {/* The plates are not a list of their own: they stand under the owner of their time; a
          plate of no owner's time — and every plate when no owner is known — follows plainly
          (customer's remark of 24.11.2026). */}
      {ownerSide && owners.length ? <h3>{t("vehicles.owners_title")}</h3> : loose.length ? <h3>{t("vehicles.plates_title")}</h3> : null}
      <ul className="plain small">
        {owners.map((o, i) => (
          <li key={i}>
            {o.name || t(`vehicles.history_owner_kind_${o.owner}`)} · {o.started_approx ? "~" : ""}
            {when(o.started_at)} — {o.ended_at ? `${o.ended_approx ? "~" : ""}${when(o.ended_at)}` : t("vehicles.period_now")}
            {o.reversed ? ` · ${t("vehicles.owner_reversed")}` : ""}
            {platesOf(o).length ? (
              <ul className="plain sub-list">
                {platesOf(o).map((p, j) => (
                  <li key={j}>{plateLine(p)}</li>
                ))}
              </ul>
            ) : null}
          </li>
        ))}
        {loose.map((p, j) => (
          <li key={`p-${j}`}>{plateLine(p)}</li>
        ))}
      </ul>
      <h3>{t("vehicles.periods_title")}</h3>
      <ul className="plain small">
        {periods.map((p, i) => (
          <li key={i}>
            {t(`vehicles.relation_${p.relation}`)} · {when(p.started_at)} — {p.ended_at ? when(p.ended_at) : t("vehicles.period_now")} ·{" "}
            {t(`vehicles.period_basis_${p.start_basis}`)}
            {p.end_basis ? ` → ${t(`vehicles.period_basis_${p.end_basis}`)}` : ""}
            {p.start_reason ? ` · ${p.start_reason}` : ""}
          </li>
        ))}
      </ul>
    </Card>
  );
}
