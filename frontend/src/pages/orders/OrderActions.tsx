import { Icon } from "../../components/icons";
import { useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router";

import { useApi } from "../../api/queries";
import type { Client, Order, RentalProposal } from "../../api/types";
import { useCommand } from "../../api/useCommand";
import { Card, ErrorMessage, Field, IconButton, Modal } from "../../components/ui";
import { companyPath, useCan, useCompany } from "../../layout/CompanyShell";
import { formatMoment, fromLocalInput, toLocalInput, zoneShort } from "../../time";
import { ClientForm, clientName } from "../clients/ClientsPage";
import { useVehicleTariffs } from "../rentals/Booking";
import { ClientFinder } from "../rentals/IssuePage";
import { employeeName, useEmployees } from "../settings/EmployeesPage";
import { useLocations } from "../settings/LocationsPage";
import { useVehicles } from "../vehicles/VehiclesPage";
import { DateField } from "../../components/PeriodControl";
import { MomentField } from "../../components/MomentField";

type Done = () => Promise<void>;
type OrderResponse = { order: Order };

export const editable = (order: Order) =>
  order.state === "preliminary" || order.state === "open" || order.state === "ready_to_close";

/** § 12.1.7 (decision З3): «Create the order» for a client or the company itself; a pre-order
 * to discuss the lines and their cost first. A button of the list opens it as a window in the
 * middle of the screen; a client who is not in the company yet is added right from it
 * (customer's remarks of 10.12.2026). */
export function NewOrder() {
  const { t } = useTranslation();
  const company = useCompany();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [internal, setInternal] = useState(false);
  const [chosen, setChosen] = useState<Client | null>(null);
  const [newClient, setNewClient] = useState(false);
  const create = useCommand<Record<string, unknown>, OrderResponse>(`/c/${company.public_id}/orders`);
  const ready = internal || chosen !== null;

  async function save(preliminary: boolean) {
    const result = await create.run({ client_id: internal ? null : chosen?.id, internal, preliminary });
    if (result) {
      await queryClient.invalidateQueries({ queryKey: ["orders", company.public_id] });
      navigate(companyPath(company, `/orders/${result.order.id}`));
    }
  }

  function close() {
    setOpen(false);
    setInternal(false);
    setChosen(null);
    setNewClient(false);
  }

  return (
    <>
      {/* The look of every button that begins a record (customer's remark of 23.12.2026). */}
      <button type="button" className="secondary" data-testid="new-order" onClick={() => setOpen(true)}>
        <Icon name="plus" size={16} /> {t("orders.new")}
      </button>
      {open && !newClient ? (
        <Modal title={t("orders.new")} onClose={close} centered>
          <div className="stack new-order" data-testid="new-order-form">
            <label className="small">
              <input type="checkbox" checked={internal} onChange={() => setInternal(!internal)} /> {t("orders.internal_order")}
            </label>
            {internal ? null : chosen ? (
              <p className="fact-edit">
                <strong>{clientName(chosen)}</strong>
                <IconButton icon="edit" label={t("rentals.change_client")} onClick={() => setChosen(null)} />
              </p>
            ) : (
              <ClientFinder onPick={setChosen} onCreate={() => setNewClient(true)} />
            )}
            <ErrorMessage error={create.error} />
            <div className="actions">
              <button type="button" className="small" disabled={create.pending || !ready} onClick={() => void save(false)}>
                {t("orders.create")}
              </button>
              <button type="button" className="secondary small" disabled={create.pending || !ready} onClick={() => void save(true)}>
                {t("orders.save_preliminary")}
              </button>
            </div>
          </div>
        </Modal>
      ) : null}
      {/* A new client: his form takes the place of the window and gives the client back to it. */}
      {open && newClient ? (
        <Modal wide title={t("clients.create_title")} onClose={() => setNewClient(false)}>
          <ClientForm
            onCreated={(created) => {
              setChosen(created);
              setNewClient(false);
            }}
          />
        </Modal>
      ) : null}
    </>
  );
}

/** § 12.2.2: «Form the order» — the same order becomes an open one; proposals become bookings. */
export function FormOrder({ order, onDone }: { order: Order; onDone: Done }) {
  const { t } = useTranslation();
  const company = useCompany();
  const can = useCan();
  const form = useCommand<Record<string, unknown>, OrderResponse>(`/c/${company.public_id}/orders/${order.id}/form`);
  // § 23.6.5 (block 14): forming the order is a right of its own.
  if (order.state !== "preliminary" || !can("order.form")) return null;
  return (
    <Card title={t("orders.preliminary_title")}>
      <p className="muted small">{t("orders.preliminary_hint")}</p>
      <ErrorMessage error={form.error} />
      <div className="actions">
        <button
          type="button"
          disabled={form.pending}
          onClick={() => void form.run({ expected_version: order.version }).then((r) => (r ? onDone() : undefined))}
        >
          {t("orders.form")}
        </button>
      </div>
    </Card>
  );
}

/** § 12.1.10 (decision З7): the responsible employee coordinates the order; no rights by itself. */
export function ResponsibleField({ order, onDone }: { order: Order; onDone: Done }) {
  const { t } = useTranslation();
  const company = useCompany();
  const can = useCan();
  const employees = useEmployees();
  const [editing, setEditing] = useState(false);
  const [employmentId, setEmploymentId] = useState(order.responsible_employment_id ?? "");
  const change = useCommand<Record<string, unknown>, OrderResponse>(
    `/c/${company.public_id}/orders/${order.id}/responsible`,
  );
  const list = employees.data?.employees ?? [];
  const current = list.find((e) => e.id === order.responsible_employment_id);
  const name = current ? employeeName(current, t) : "—";
  const allowed = editable(order) && can("order.assign_responsible");

  async function submit(event: FormEvent) {
    event.preventDefault();
    const result = await change.run({ employment_id: employmentId, expected_version: order.version });
    if (result) {
      setEditing(false);
      await onDone();
    }
  }

  // The value and its pencil keep one line; the change opens in a window (customer's remarks
  // of 09.12.2026).
  return (
    <span className="fact-edit">
      <span>{name}</span>
      {allowed ? <IconButton icon="edit" label={t("orders.change_responsible")} onClick={() => setEditing(true)} /> : null}
      {editing && allowed ? (
        <Modal centered title={t("orders.responsible")} onClose={() => setEditing(false)}>
          <form onSubmit={submit}>
            <Field label={t("orders.responsible")}>
              <select value={employmentId} onChange={(e) => setEmploymentId(e.target.value)}>
                <option value="">—</option>
                {list
                  .filter((e) => e.state === "active")
                  .map((e) => (
                    <option key={e.id} value={e.id}>
                      {employeeName(e, t)}
                    </option>
                  ))}
              </select>
            </Field>
            <ErrorMessage error={change.error} />
            <div className="actions">
              <button type="submit" disabled={change.pending || !employmentId}>
                {t("common.save")}
              </button>
            </div>
          </form>
        </Modal>
      ) : null}
    </span>
  );
}

/** § 12.2.1 (decision З4): the whole order before its operations start, with a reason; payments
 * stay as an overpayment. */
export function CancelOrder({ order, onDone }: { order: Order; onDone: Done }) {
  const { t } = useTranslation();
  const company = useCompany();
  const can = useCan();
  const [reason, setReason] = useState("");
  const cancel = useCommand<Record<string, unknown>, OrderResponse>(`/c/${company.public_id}/orders/${order.id}/cancel`);
  if (!editable(order) || !can("order.cancel")) return null;

  async function submit(event: FormEvent) {
    event.preventDefault();
    const result = await cancel.run({ reason, expected_version: order.version });
    if (result) {
      setReason("");
      await onDone();
    }
  }

  return (
    <Card title={t("orders.cancel_title")}>
      <p className="muted small">{t("orders.cancel_hint")}</p>
      <form onSubmit={submit}>
        <div className="row">
          <Field label={t("orders.cancel_reason")}>
            <input value={reason} onChange={(e) => setReason(e.target.value)} />
          </Field>
        </div>
        <ErrorMessage error={cancel.error} />
        <div className="actions">
          <button type="submit" className="danger" disabled={cancel.pending || !reason.trim()}>
            {t("orders.cancel")}
          </button>
        </div>
      </form>
    </Card>
  );
}

/** Rentals offered in a preliminary order (decision З2): vehicle, tariff and planned period with
 * the cost; an overlap with another operation of the vehicle is only a warning until forming. */
export function RentalProposals({ order, onDone }: { order: Order; onDone: Done }) {
  const { t, i18n } = useTranslation();
  const company = useCompany();
  const can = useCan();
  const queryClient = useQueryClient();
  const key = ["rental-proposals", company.public_id, order.id];
  const url = `/c/${company.public_id}/orders/${order.id}/rental-proposals`;
  const proposals = useApi<{ proposals: RentalProposal[] }>(key, url, order.state === "preliminary");
  const vehicles = useVehicles();
  const locations = useLocations();
  const [vehicleId, setVehicleId] = useState("");
  const [tariffId, setTariffId] = useState("");
  const [locationId, setLocationId] = useState("");
  // The planned start opens on the current day and time (decision of 15.11.2026).
  const [start, setStart] = useState(() => toLocalInput(new Date(), company.timezone ?? "UTC"));
  const [end, setEnd] = useState("");
  const tariffs = useVehicleTariffs(vehicleId);
  const add = useCommand<Record<string, unknown>, { proposal: RentalProposal }>(url);
  const withdraw = useCommand<{ rental_id: string; expected_version: number }, { ok: boolean }>(
    (body) => `/c/${company.public_id}/rentals/${body.rental_id}/withdraw-proposal`,
  );
  if (order.state !== "preliminary" || order.is_internal) return null;
  const zone = (locations.data?.locations ?? []).find((l) => l.id === locationId)?.timezone ?? company.timezone ?? "UTC";
  const vehicleName = new Map((vehicles.data?.vehicles ?? []).map((v) => [v.id, `${v.name} · ${v.vehicle_id}`]));
  const rentable = (vehicles.data?.vehicles ?? []).filter((v) => v.contexts.includes("rental"));
  const may = can("rental.book");

  async function refresh() {
    await queryClient.invalidateQueries({ queryKey: key });
    await onDone();
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    const result = await add.run({
      vehicle_card_id: vehicleId,
      tariff_id: tariffId,
      issue_location_id: locationId,
      planned_start: fromLocalInput(start, zone),
      planned_end: fromLocalInput(end, zone),
    });
    if (result) {
      setVehicleId("");
      setTariffId("");
      await refresh();
    }
  }

  async function remove(proposal: RentalProposal) {
    const result = await withdraw.run({ rental_id: proposal.id, expected_version: proposal.version });
    if (result) await refresh();
  }

  const items = proposals.data?.proposals ?? [];
  return (
    <Card title={t("orders.proposals")}>
      {items.length === 0 ? <p className="muted">{t("orders.no_proposals")}</p> : null}
      {items.length ? (
        <table>
          <tbody>
            {items.map((p) => (
              <tr key={p.id}>
                <td>{vehicleName.get(p.vehicle_card_id) ?? "—"}</td>
                <td>{p.tariff_name ?? "—"}</td>
                <td className="small">
                  {formatMoment(p.planned_start, p.calc_timezone, i18n.language)} —{" "}
                  {formatMoment(p.planned_end, p.calc_timezone, i18n.language)}
                </td>
                <td>{p.estimate ? `${p.estimate.amount} ${p.estimate.currency}` : "—"}</td>
                <td>{p.conflicts.length ? <span className="alert warn">{t("orders.proposal_conflict")}</span> : null}</td>
                <td>
                  {may ? (
                    <button type="button" className="secondary" disabled={withdraw.pending} onClick={() => void remove(p)}>
                      {t("orders.withdraw_proposal")}
                    </button>
                  ) : null}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}
      <ErrorMessage error={withdraw.error} />
      {may ? (
        <form onSubmit={submit}>
          <h3>{t("orders.add_proposal")}</h3>
          <div className="row">
            <Field label={t("rentals.vehicle")}>
              <select
                value={vehicleId}
                onChange={(e) => {
                  setVehicleId(e.target.value);
                  setTariffId("");
                }}
              >
                <option value="">—</option>
                {rentable.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.name} · {v.vehicle_id}
                  </option>
                ))}
              </select>
            </Field>
            <Field label={t("rentals.tariff")}>
              <select value={tariffId} onChange={(e) => setTariffId(e.target.value)}>
                <option value="">—</option>
                {(tariffs.data?.tariffs ?? []).map((x) => (
                  <option key={x.id} value={x.id}>
                    {x.name} · {x.currency}
                  </option>
                ))}
              </select>
            </Field>
            <Field label={t("rentals.issue_location")}>
              <select value={locationId} onChange={(e) => setLocationId(e.target.value)}>
                <option value="">—</option>
                {(locations.data?.locations ?? []).map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.name}
                  </option>
                ))}
              </select>
            </Field>
          </div>
          <div className="row">
            <Field label={t("bookings.planned_start")} hint={zoneShort(zone)} hintTitle={zone}>
              <MomentField value={start} onChange={setStart} />
            </Field>
            <Field label={t("rentals.planned_end")} hint={zoneShort(zone)} hintTitle={zone}>
              <MomentField value={end} onChange={setEnd} />
            </Field>
          </div>
          <ErrorMessage error={add.error} />
          <div className="actions">
            <button type="submit" disabled={add.pending || !vehicleId || !tariffId || !start || !end}>
              {t("orders.add_proposal")}
            </button>
          </div>
        </form>
      ) : null}
    </Card>
  );
}

/** § 12.2.6: the term of payment of the order's debt; past it an unpaid balance is overdue. */
export function PaymentDueField({ order, onDone }: { order: Order; onDone: Done }) {
  const { t } = useTranslation();
  const company = useCompany();
  const can = useCan();
  const [editing, setEditing] = useState(false);
  const [dueOn, setDueOn] = useState(order.payment_due_on ?? "");
  const change = useCommand<Record<string, unknown>, OrderResponse>(
    `/c/${company.public_id}/orders/${order.id}/payment-due`,
  );
  const allowed = order.state !== "cancelled" && can("order.edit");

  async function save(value: string | null) {
    const result = await change.run({ due_on: value, expected_version: order.version });
    if (result) {
      setEditing(false);
      await onDone();
    }
  }

  return (
    <span className="fact-edit">
      <span>{order.payment_due_on ?? t("orders.payment_due_none")}</span>
      {allowed ? <IconButton icon="edit" label={t("orders.payment_due_set")} onClick={() => setEditing(true)} /> : null}
      {order.overdue ? <span className="badge danger">{t("orders.overdue")}</span> : null}
      {editing ? (
        <Modal centered title={t("orders.payment_due")} onClose={() => setEditing(false)}>
          <form
            onSubmit={(event: FormEvent) => {
              event.preventDefault();
              void save(dueOn || null);
            }}
          >
            <Field label={t("orders.payment_due")} hint={t("orders.payment_due_hint")}>
              <DateField value={dueOn} onChange={(day) => setDueOn(day)} />
            </Field>
            <ErrorMessage error={change.error} />
            <div className="actions">
              <button type="submit" disabled={change.pending || !dueOn}>
                {t("common.save")}
              </button>
              {order.payment_due_on ? (
                <button type="button" className="secondary" disabled={change.pending} onClick={() => void save(null)}>
                  {t("orders.payment_due_clear")}
                </button>
              ) : null}
            </div>
          </form>
        </Modal>
      ) : null}
    </span>
  );
}
