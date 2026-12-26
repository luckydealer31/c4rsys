import { VisitIntake } from "../tyres/VisitIntake";
import { ReopenOrder, SaleAdder, SaleGoods } from "../warehouse/Sales";
import { OrderApprovals } from "./Approvals";
import { NewTripForm } from "../trips/TripsPage";
import { OrderDiscountsCard, useOrderDiscounts } from "./Discounts";
import { useQueryClient } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Link, useParams, useSearchParams } from "react-router";

import { api, type ApiError } from "../../api/client";
import { useApi } from "../../api/queries";
import type { Client, JournalEntry, Order } from "../../api/types";
import { useCommand } from "../../api/useCommand";
import { Card, ErrorMessage, Field, Loading, Modal, SortArrow, Switch } from "../../components/ui";
import { useKept } from "../../components/kept";
import { HeadMenu, Ticks } from "../vehicles/fleetColumns";
import { CardWindow, LinkWindows } from "../../components/CardWindow";
import { useColumns } from "../../components/columns";
import { SectionSearch } from "../search/SearchPage";
import { companyPath, useCan, useCompany } from "../../layout/CompanyShell";
import { FinanceTabs } from "../../layout/CompanyTabs";
import { SubBar } from "../../layout/SubBar";
import { TagsLine } from "../tags/Tags";
import { PeriodControl, useStoredDates } from "../../components/PeriodControl";
import { formatMoment, toLocalInput } from "../../time";
import { clientName } from "../clients/ClientsPage";
import { LinkedTasks } from "../tasks/TasksPage";
import { LinkedDocuments } from "../documents/DocumentsPage";
import { CashReceipt, usePayments } from "../finance/CashReceipt";
import { ClientFinder } from "../rentals/IssuePage";
import { OrderServiceAdder, OrderServices } from "../rentals/Services";
import { useCashAccounts } from "../finance/FinancePage";
import { JournalTable, useRestOfScreen } from "../settings/EmployeesPage";
import { CancelOrder, editable, FormOrder, NewOrder, PaymentDueField, RentalProposals, ResponsibleField } from "./OrderActions";

export function useOrders() {
  const company = useCompany();
  const can = useCan();
  return useApi<{ orders: Order[] }>(["orders", company.public_id], `/c/${company.public_id}/orders`, can("order.view"));
}

export function useClientNames(enabled: boolean) {
  const company = useCompany();
  const clients = useApi<{ clients: Client[] }>(
    ["clients", company.public_id, ""],
    `/c/${company.public_id}/clients?q=`,
    enabled,
  );
  return new Map((clients.data?.clients ?? []).map((c) => [c.id, clientName(c)]));
}

/** The sum of an order in the list: what is charged, per currency. What is paid and what is left
 * stand in the order itself, the list has the state of the payment (customer's decision of
 * 20.12.2026). Nothing charged — nothing written. */
export function OrderAmountsText({ order }: { order: Order }) {
  const { t } = useTranslation();
  return (
    <>
      {Object.entries(order.estimated ?? {}).map(([currency, amount]) => (
        <div key={`estimated-${currency}`}>
          {t("orders.estimated", { amount, currency })}
        </div>
      ))}
      {Object.entries(order.amounts)
        .filter(([, a]) => Number(a.charged) > 0)
        .map(([currency, a]) => (
          <div key={currency}>
            {a.charged} {currency}
          </div>
        ))}
    </>
  );
}

// Goods and services have cards of their own; rental proposals are listed apart (decision З2).
const isLine = (op: Order["operations"][number]) =>
  op.type !== "sale" && op.type !== "service" && op.type !== "approval" && op.state !== "proposed";

/** An order still open with nothing in it: no position, or cancelled ones only. */
function isEmpty(order: Order) {
  return (
    ["preliminary", "open", "ready_to_close"].includes(order.state) &&
    order.operations.every((op) => ["cancelled", "annulled", "removed"].includes(op.state))
  );
}

/** Whether money stands in the order: charged or paid. Such an order is decided one by one. */
function hasMoney(order: Order) {
  return Object.values(order.amounts).some((a) => Number(a.charged) !== 0 || Number(a.paid) !== 0);
}

/** The orders without positions are cancelled at once, with one reason (customer's decision of
 * 16.11.2026). Each is cancelled by the command of the order; those with money charged or paid
 * are left to be opened one by one. Needs the right «Cancel orders». */
function CancelEmpty({ orders }: { orders: Order[] }) {
  const { t } = useTranslation();
  const company = useCompany();
  const can = useCan();
  const queryClient = useQueryClient();
  const [reason, setReason] = useState("");
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState<number[]>([]);
  const plain = orders.filter((order) => !hasMoney(order));
  const withMoney = orders.length - plain.length;
  if (!can("order.cancel") || orders.length === 0) return null;

  async function run() {
    setPending(true);
    const refused: number[] = [];
    for (const order of plain) {
      try {
        await api(`/c/${company.public_id}/orders/${order.id}/cancel`, {
          method: "POST",
          // The server looks again: an order that got a position meanwhile is left alone.
          body: { reason, expected_version: order.version, only_if_empty: true },
          idempotencyKey: crypto.randomUUID(),
        });
      } catch {
        refused.push(order.number);
      }
    }
    setFailed(refused);
    setReason("");
    setPending(false);
    await queryClient.invalidateQueries({ queryKey: ["orders", company.public_id] });
    await queryClient.invalidateQueries({ queryKey: ["order", company.public_id] });
  }

  return (
    <Card>
      <div className="row compact">
        <div className="w-wide">
          <Field label={t("orders.cancel_reason")}>
            <input value={reason} onChange={(e) => setReason(e.target.value)} />
          </Field>
        </div>
        <button
          type="button"
          className="danger beside-field"
          disabled={pending || plain.length === 0 || !reason.trim()}
          onClick={() => void run()}
        >
          {t("orders.cancel_empty", { count: plain.length })}
        </button>
      </div>
      {withMoney ? <p className="muted small">{t("orders.cancel_empty_money", { count: withMoney })}</p> : null}
      {failed.length ? (
        <p className="alert error">{t("orders.cancel_empty_failed", { numbers: failed.map((n) => `№ ${n}`).join(", ") })}</p>
      ) : null}
    </Card>
  );
}

/** The state of the payment of an order, the worst first (customer's decisions of 20.12.2026):
 * the worst of the currencies is shown, an overpaid order is a paid one, a cancelled order has
 * its state of payment as any other. Nothing charged and nothing paid — no state. */
const PAY_STATES = ["overdue", "unpaid", "partial", "paid"] as const;
type PayState = (typeof PAY_STATES)[number];

/** The columns of the list the orders are chosen by, and the states of an order in their order. */
const PICKS = ["client", "pay", "state"] as const;
type Pick = (typeof PICKS)[number];
const ORDER_STATES: Order["state"][] = ["preliminary", "open", "ready_to_close", "closed", "terminated", "cancelled"];

export function payStateOf(order: Order): PayState | "" {
  if (order.overdue) return "overdue";
  const moved = Object.values(order.amounts).filter((m) => Number(m.charged) > 0 || Number(m.paid) > 0);
  if (!moved.length) return "";
  const states: PayState[] = moved.map((m) => (Number(m.to_pay) > 0 ? (Number(m.paid) > 0 ? "partial" : "unpaid") : "paid"));
  return PAY_STATES.find((state) => states.includes(state)) ?? "";
}

/** Orders of the company (§ 12.2.3). */
export function OrdersPage() {
  const { t, i18n } = useTranslation();
  const company = useCompany();
  const can = useCan();
  const [params, setParams] = useSearchParams();
  const q = params.get("q") ?? "";
  // The debt is no tabs any more: the orders are chosen by the state of the payment in the head
  // of its column (customer's decision of 20.12.2026).
  const filtered = Boolean(q);
  const all = useOrders();
  const query = new URLSearchParams(q ? { q } : {}).toString();
  const found = useApi<{ orders: Order[] }>(
    ["orders", company.public_id, "filtered", query],
    `/c/${company.public_id}/orders?${query}`,
    filtered && can("order.view"),
  );
  const orders = filtered ? found : all;
  const names = useClientNames(can("client.list"));
  const zone = company.timezone ?? "UTC";
  // Orders left without positions — everything in them was cancelled — are found by a switch
  // and cancelled at once (customer's decision of 16.11.2026).
  const [emptyOnly, setEmptyOnly] = useState(false);
  const cols = useColumns("orders");
  const shown = (orders.data?.orders ?? []).filter((order) => !emptyOnly || isEmpty(order));
  // The heads of the columns are those of the list of the rentals (customer's remark of
  // 20.12.2026): the client, the payment and the state are chosen in their heads, and the choice
  // is kept between the visits; the list is ordered by the number — the last first — or by the
  // day it was made, and the arrow stands at the column it is ordered by.
  const [kept, keep] = useKept<Partial<Record<Pick, string[]>>>(`orders:${company.public_id}`, {});
  const [sort, setSort] = useState<{ by: "number" | "created"; desc: boolean }>({ by: "number", desc: true });
  const clientOf = (order: Order) => (order.is_internal ? t("orders.internal") : (names.get(order.client_id ?? "") ?? ""));
  const valueOf: Record<Pick, (order: Order) => string> = { client: clientOf, pay: payStateOf, state: (order) => order.state };
  const offered: Record<Pick, string[]> = {
    client: [...new Set(shown.map(clientOf).filter(Boolean))].sort((a, b) => a.localeCompare(b)),
    pay: PAY_STATES.filter((state) => shown.some((order) => payStateOf(order) === state)),
    state: ORDER_STATES.filter((state) => shown.some((order) => order.state === state)),
  };
  const chosen = Object.fromEntries(
    PICKS.map((pick) => [pick, (kept[pick] ?? []).filter((one) => offered[pick].includes(one))]),
  ) as Record<Pick, string[]>;
  // The days the orders were made on are chosen in the calendar of the payments and the
  // rentals — alone until a day is chosen, kept between the visits (customer's remark of
  // 21.12.2026). A day is counted in the time zone of the company, as the list shows it.
  const [from, to, setDates] = useStoredDates(`c4r.dates.${company.public_id}.orders`);
  const today = toLocalInput(new Date(), zone).slice(0, 10);
  const dayOf = (moment: string) => new Intl.DateTimeFormat("en-CA", { timeZone: zone }).format(new Date(moment));
  const listed = shown
    .filter((order) => (!from || dayOf(order.created_at) >= from) && (!to || dayOf(order.created_at) <= to))
    .filter((order) => PICKS.every((pick) => !chosen[pick].length || chosen[pick].includes(valueOf[pick](order))))
    .sort((a, b) => {
      const step = sort.by === "number" ? a.number - b.number : a.created_at.localeCompare(b.created_at) || a.number - b.number;
      return sort.desc ? -step : step;
    });
  const sortHead = (by: "number" | "created", label: string, first: boolean) => {
    const mine = sort.by === by;
    return (
      <th
        className={by === "number" ? "number-col" : undefined}
        data-col={by}
        data-lock={by === "number" ? "" : undefined}
        aria-sort={mine ? (sort.desc ? "descending" : "ascending") : undefined}
      >
        <button
          type="button"
          className={by === "number" ? "link number-sort" : "link number-sort moment-sort"}
          onClick={() => setSort({ by, desc: mine ? !sort.desc : first })}
        >
          <span>{label}</span>
          {mine ? <SortArrow down={sort.desc} /> : null}
        </button>
      </th>
    );
  };
  const pickHead = (pick: Pick, label: string, labelOf?: (value: string) => string) =>
    offered[pick].length < 2 ? (
      <th data-col={pick}>{label}</th>
    ) : (
      <HeadMenu label={label} col={pick} sorted={null} narrowed={chosen[pick].length > 0}>
        <Ticks values={offered[pick]} chosen={chosen[pick]} onChange={(next) => keep({ ...kept, [pick]: next })} labelOf={labelOf} />
      </HeadMenu>
    );

  // The list takes what is left of the screen under the tabs and the filters and is scrolled in
  // itself (customer's remarks of 10.12.2026).
  const [box, height] = useRestOfScreen(`${listed.length}:${emptyOnly}`, 104, 120);

  function apply(next: { q?: string }) {
    setParams(next.q ? { q: next.q } : {});
  }

  return (
    <div className="page full">
      <h1 className="sr-only">{t("nav.orders")}</h1>
      <FinanceTabs
        current="orders"
        end={
          <div className="section-end">
            <SectionSearch compact value={q} onSearch={(text) => apply({ q: text })} />
          </div>
        }
      />
      {/* No heading over the list — the tab names the page; the filters stand at the top and
          «New order» opposite them, at the right (customer's remarks of 10.12.2026). The filter
          of the debt is tabs under the tabs, as in the park, and the search is the one of the
          other lists (customer's decision of 11.12.2026). */}
      <SubBar
        main={
      <div className="tabs-bar" data-testid="orders-bar">
        <div className="tabs-after">
          <Switch name={t("orders.filter_empty")} checked={emptyOnly} onChange={setEmptyOnly}>
            {t("orders.filter_empty")}
          </Switch>
          <PeriodControl from={from} to={to} today={today} onDates={setDates} />
        </div>
      </div>
        }
        end={can("order.create") ? (
          <div className="section-actions">
            <NewOrder />
          </div>
        ) : null}
      />
      {emptyOnly ? <CancelEmpty orders={listed} /> : null}
      <Card>
        {cols.button}
        {orders.isLoading ? <Loading /> : null}
        <ErrorMessage error={orders.error as ApiError} />
        {orders.data?.orders.length === 0 ? <p className="muted">{t("orders.none")}</p> : null}
        {orders.data?.orders.length && listed.length === 0 ? (
          <p className="muted">{t(emptyOnly ? "orders.none_empty" : "search.nothing")}</p>
        ) : null}
        {listed.length ? (
          // Only the list is scrolled, not the whole page; its heading stays in sight.
          <div className="scroll-window" data-testid="orders-window" ref={box} style={{ maxHeight: height }}>
          <table ref={cols.ref}>
            <thead>
              <tr>
                {sortHead("number", t("rentals.number_column"), true)}
                {pickHead("client", t("orders.client"))}
                {sortHead("created", t("orders.created"), false)}
                <th data-col="amounts">{t("orders.amounts")}</th>
                {pickHead("pay", t("orders.pay"), (state) => t(`orders.pay_${state}`))}
                {pickHead("state", t("orders.state"), (state) => t(`orders.state_${state}`))}
              </tr>
            </thead>
            <tbody>
              {listed.map((order) => (
                <tr key={order.id}>
                  <td className="number-col">
                    <Link to={companyPath(company, `/orders/${order.id}`)}>№ {order.number}</Link>
                  </td>
                  <td>{clientOf(order)}</td>
                  <td>{formatMoment(order.created_at, zone, i18n.language)}</td>
                  <td data-sum="">
                    <OrderAmountsText order={order} />
                  </td>
                  <PayCell order={order} />
                  <td>{t(`orders.state_${order.state}`)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          </div>
        ) : null}
      </Card>
    </div>
  );
}

function PayCell({ order }: { order: Order }) {
  const { t } = useTranslation();
  const state = payStateOf(order);
  return (
    <td className="state-col" data-pay={state}>
      {state ? <span className={state === "overdue" ? "badge danger" : "badge"}>{t(`orders.pay_${state}`)}</span> : null}
    </td>
  );
}

/** Order card (STAGE1_SCREENS): number, client, responsible, lines (a rental is its own line),
 * amounts, payments, state; «Close» with the list of unmet conditions; cash receipt; history. */
export function OrderPage() {
  const { id = "" } = useParams();
  return <OrderView id={id} />;
}

const ORDER_LINK = /\/c\/[^/]+\/orders\/([0-9a-f-]{36})$/;

/** A link to an order opens its window (customer's decision of 18.12.2026). */
export function OrderWindows({ children }: { children: ReactNode }) {
  return (
    <LinkWindows pattern={ORDER_LINK} render={(id, onClose) => <OrderView key={id} id={id} onClose={onClose} />}>
      {children}
    </LinkWindows>
  );
}

/** The card of an order: on its page, or — with `onClose` — in a window over the page it is
 * opened from, in the frame of the window of a trip (customer's decision of 18.12.2026). */
export function OrderView({ id, onClose }: { id: string; onClose?: () => void }) {
  const { t, i18n } = useTranslation();
  const company = useCompany();
  const can = useCan();
  const queryClient = useQueryClient();
  const key = ["order", company.public_id, id];
  const order = useApi<{ order: Order }>(key, `/c/${company.public_id}/orders/${id}`);
  const history = useApi<{ history: JournalEntry[] }>(
    ["order-history", company.public_id, id],
    `/c/${company.public_id}/orders/${id}/history`,
    // Who did what is not for everyone who sees the order (customer's decision of 16.12.2026).
    can("history.view"),
  );
  const payments = usePayments();
  const accounts = useCashAccounts();
  const data = order.data?.order;
  const client = useApi<{ client: Client }>(
    ["client", company.public_id, data?.client_id ?? ""],
    `/c/${company.public_id}/clients/${data?.client_id ?? ""}`,
    Boolean(data?.client_id) && (can("client.find") || can("client.list")),
  );
  const close = useCommand<Record<string, unknown>, { order: Order }>(`/c/${company.public_id}/orders/${id}/close`);
  const [shown, setWindow] = useState<"pay" | "goods" | "service" | "tyres" | "delivery" | "discounts" | "cancel" | null>(null);
  const [tab, setTab] = useState<"payments" | "documents" | "tasks" | "history">("payments");
  const discounts = useOrderDiscounts(id);
  if (onClose && !data) {
    return (
      <CardWindow title={t("orders.order")} tab={t("orders.order")} onClose={onClose}>
        {order.isLoading ? <Loading /> : <ErrorMessage error={order.error as ApiError} />}
      </CardWindow>
    );
  }
  if (order.isLoading) {
    return (
      <div className="page">
        <Loading />
      </div>
    );
  }
  if (!data) {
    return (
      <div className="page">
        <ErrorMessage error={order.error as ApiError} />
      </div>
    );
  }
  const current = data;
  const zone = company.timezone ?? "UTC";
  const when = (value: string | null) => formatMoment(value, zone, i18n.language);
  const accountName = new Map((accounts.data?.cash_accounts ?? []).map((a) => [a.id, a.name]));
  const own = (payments.data?.payments ?? []).filter((p) => p.allocations.some((a) => a.order_id === current.id));
  const open = current.state === "open" || current.state === "ready_to_close";

  async function refresh() {
    for (const k of [
      key,
      ["order-history", company.public_id, id],
      ["orders", company.public_id],
      ["payments", company.public_id],
      // Closing sells the goods and reopening allows their correction (§ 11.9).
      ["sale-lines", company.public_id, id],
      ["warehouse-stock", company.public_id],
      ["rental-proposals", company.public_id, id],
      ["order-services", company.public_id, id],
      ["rentals", company.public_id],
    ]) {
      await queryClient.invalidateQueries({ queryKey: k });
    }
  }

  const canPay = open && Boolean(current.client_id) && can("finance.payment.receive");
  // Of an application the company does not have nothing is offered (they are independent).
  const canGoods =
    open && Boolean(current.client_id) && company.context_types.includes("warehouse") && can("warehouse.sell");
  const canService =
    (open || current.state === "preliminary") && Boolean(current.client_id) && can("order.edit");
  const canWorks = editable(current) && can("order.edit");
  const hasRental = current.operations.some(
    (op) => op.type === "rental" && op.state !== "proposed" && op.state !== "cancelled",
  );
  const tabs: { id: typeof tab; label: string }[] = [
    { id: "payments", label: t("orders.payments") },
    { id: "documents", label: t("nav.documents") },
    { id: "tasks", label: t("nav.tasks") },
  ];
  // In the window the history is under its sign beside the state, not a tab of the block.
  if (can("history.view") && !onClose) tabs.push({ id: "history", label: t("rentals.history") });
  const stateBadge = (
    <span className={`badge${current.state === "ready_to_close" || current.state === "closed" ? " ok" : ""}`}>
      {t(`orders.state_${current.state}`)}
    </span>
  );

  const card = (
    <div className={onClose ? "order-page order-window" : "page order-page"}>
      {/* The head names the order and holds its main actions (customer's decision of
          09.12.2026): the payment, the closing, the cancel — each opens a window. */}
      <div className="order-head">
        {onClose ? null : (
          <h1>
            {t("orders.order")} № {current.number} {stateBadge}
          </h1>
        )}
        {onClose ? null : <TagsLine kind="order" id={current.id} />}
        {/* The cancel, the payment, the closing — in this order, the closing at the right edge
            (customer's remark of 09.12.2026). */}
        <div className="actions">
          {editable(current) && can("order.cancel") ? (
            <button type="button" className="secondary" onClick={() => setWindow("cancel")}>
              {t("orders.cancel_button")}
            </button>
          ) : null}
          {canPay ? (
            <button type="button" className="secondary" onClick={() => setWindow("pay")}>
              {t("payments.pay")}
            </button>
          ) : null}
          {open && can("order.close") ? (
            <button
              type="button"
              disabled={close.pending || current.closing_conditions.length > 0}
              onClick={() => void close.run({ expected_version: current.version }).then((r) => (r ? refresh() : undefined))}
            >
              {t("orders.close")}
            </button>
          ) : null}
        </div>
      </div>
      <ErrorMessage error={close.error} />

      <div className="order-grid">
        <div className="order-main">
          <OrderApprovals orderId={current.id} onChange={refresh} />
          <section className="card order-contents" data-testid="order-contents">
            <div className="order-contents-head">
              <h2>{t("orders.contents")}</h2>
              <div className="actions">
                {canGoods ? (
                  <button type="button" className="secondary small" onClick={() => setWindow("goods")}>
                    + {t("orders.add_goods")}
                  </button>
                ) : null}
                {canService ? (
                  <button type="button" className="secondary small" onClick={() => setWindow("service")}>
                    + {t("orders.add_service")}
                  </button>
                ) : null}
                {canWorks && company.context_types.includes("service") && can("service.create") ? (
                  <Link className="button secondary small" to={companyPath(company, `/service/operations/new?order=${current.id}`)}>
                    + {t("orders.add_work")}
                  </Link>
                ) : null}
                {canWorks && company.context_types.includes("tyres") && can("tyres.create") ? (
                  <button type="button" className="secondary small" onClick={() => setWindow("tyres")}>
                    + {t("contexts.tyres")}
                  </button>
                ) : null}
                {/* A delivery belongs to a rental: without a rental in the order there is none
                    (customer's decision of 09.12.2026). It is added in a window. */}
                {canWorks && can("delivery.create") && current.state !== "preliminary" && hasRental ? (
                  <button type="button" className="secondary small" onClick={() => setWindow("delivery")}>
                    + {t("orders.add_delivery")}
                  </button>
                ) : null}
                {discounts.any ? (
                  <button type="button" className="secondary small" onClick={() => setWindow("discounts")}>
                    {t("discounts.title")}
                  </button>
                ) : null}
              </div>
            </div>
            {current.operations.some(isLine) ? (
              <table data-testid="order-lines">
                <tbody>
                  {current.operations.filter(isLine).map((op) => (
                    <tr key={op.id}>
                      <td>
                        {op.type === "rental" ? (
                          <Link to={companyPath(company, `/rentals/${op.id}`)}>{t("orders.line_rental")}</Link>
                        ) : op.type === "service_work" ? (
                          <Link to={companyPath(company, `/service/operations/${op.id}`)}>{t("orders.line_service_work")}</Link>
                        ) : op.type === "tyre_visit" ? (
                          <Link to={companyPath(company, `/tyres/visits/${op.id}`)}>{t("contexts.tyres")}</Link>
                        ) : op.type === "delivery" ? (
                          <Link to={companyPath(company, `/trips/${op.id}`)}>{t("orders.line_delivery")}</Link>
                        ) : (
                          t(`orders.line_${op.type}`)
                        )}
                      </td>
                      <td>
                        {op.type === "rental"
                          ? t(`rentals.state_${op.state}`)
                          : op.type === "service_work"
                            ? t(`service.state_${op.state}`)
                            : op.type === "tyre_visit"
                            ? t(`tyres.state_${op.state}`)
                            : op.type === "delivery"
                              ? t(`trips.state_${op.state}`)
                              : t(`orders.op_state_${op.state}`)}
                      </td>
                      <td>{op.finished ? t("orders.finished") : t("orders.not_finished")}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : null}
            <FormOrder order={current} onDone={refresh} />
            <RentalProposals order={current} onDone={refresh} />
            <OrderServices order={current} onChange={refresh} adder={false} />
            <SaleGoods order={current} onChange={refresh} adder={false} />
            <p className="muted small order-contents-empty">{t("orders.contents_empty")}</p>
          </section>
          <ReopenOrder order={current} onDone={refresh} />

          {/* Payments, documents, tasks and the history share one block with tabs. */}
          <section className="card order-tabs" data-testid="order-tabs">
            <div className="tabs left" role="tablist">
              {tabs.map((x) => (
                <button
                  key={x.id}
                  type="button"
                  role="tab"
                  aria-selected={tab === x.id}
                  className={tab === x.id ? "active" : ""}
                  onClick={() => setTab(x.id)}
                >
                  {x.label}
                </button>
              ))}
            </div>
            {tab === "payments" ? (
              <>
                {own.length === 0 ? <p className="muted">{t("orders.no_payments")}</p> : null}
                {own.length ? (
                  <table>
                    <tbody>
                      {own.map((p) => (
                        <tr key={p.id}>
                          <td>№ {p.number}</td>
                          <td>{when(p.posted_at)}</td>
                          <td>{accountName.get(p.cash_account_id) ?? "—"}</td>
                          <td>
                            {p.allocations.find((a) => a.order_id === current.id)?.amount} {p.currency}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                ) : null}
              </>
            ) : null}
            {tab === "documents" ? <LinkedDocuments objectType="order" objectId={current.id} /> : null}
            {tab === "tasks" ? <LinkedTasks objectType="order" objectId={current.id} /> : null}
            {tab === "history" ? (
              <>
                {history.isLoading ? <Loading /> : null}
                <ErrorMessage error={history.error as ApiError} />
                <JournalTable entries={history.data?.history ?? []} timeZone={zone} />
              </>
            ) : null}
          </section>
        </div>

        <aside className="order-aside">
          <Card>
            <dl className="facts">
              <dt>{t("orders.client")}</dt>
              <dd>
                {current.is_internal ? (
                  t("orders.internal")
                ) : client.data ? (
                  <Link to={companyPath(company, `/clients/${client.data.client.id}`)}>{clientName(client.data.client)}</Link>
                ) : current.client_id ? (
                  "—"
                ) : (
                  <SetClient key={current.version} order={current} onDone={refresh} />
                )}
              </dd>
              <dt>{t("orders.responsible")}</dt>
              <dd>
                <ResponsibleField key={current.version} order={current} onDone={refresh} />
              </dd>
              <dt>{t("orders.payment_due")}</dt>
              <dd>
                <PaymentDueField key={`due-${current.version}`} order={current} onDone={refresh} />
              </dd>
              <dt>{t("orders.created")}</dt>
              <dd>{when(current.created_at)}</dd>
              {current.cancelled_at ? (
                <>
                  <dt>{t("orders.cancelled")}</dt>
                  <dd>
                    {when(current.cancelled_at)} · {current.cancel_reason}
                  </dd>
                </>
              ) : null}
              {current.closed_at ? (
                <>
                  <dt>{t("orders.closed")}</dt>
                  <dd>{when(current.closed_at)}</dd>
                </>
              ) : null}
            </dl>
          </Card>
          <OrderTotals order={current} off={discounts.off} />
          {open && can("order.close") ? (
            <Card title={t("orders.closing")}>
              {current.closing_conditions.length ? (
                <ul className="small">
                  {current.closing_conditions.map((c) => (
                    <li key={`${c.id}-${c.condition}`}>
                      {c.operation === "service" || c.operation === "service_work" || c.operation === "tyre_visit" || c.operation === "delivery"
                        ? t(`orders.condition_${c.condition}_${c.operation}`)
                        : t(`orders.condition_${c.condition}`, { operation: t(`orders.operation_${c.operation}`) })}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="small">{t("orders.ready_to_close")}</p>
              )}
            </Card>
          ) : null}
        </aside>
      </div>

      {/* Every action of the page opens a window in the middle of the screen. */}
      {shown === "pay" && current.client_id ? (
        <Modal roomy centered title={t("payments.receive_title")} onClose={() => setWindow(null)}>
          <CashReceipt
            bare
            clientId={current.client_id}
            order={current}
            onDone={async () => {
              setWindow(null);
              await refresh();
            }}
          />
        </Modal>
      ) : null}
      {shown === "goods" ? (
        <Modal roomy title={`${t("orders.add_goods")}: ${t("orders.order")} № ${current.number}`} onClose={() => setWindow(null)}>
          <SaleAdder
            orderId={current.id}
            onAdded={async (result) => {
              if (result === null) return;
              setWindow(null);
              await queryClient.invalidateQueries({ queryKey: ["warehouse-stock", company.public_id] });
              await refresh();
            }}
          />
        </Modal>
      ) : null}
      {shown === "tyres" ? (
        <VisitIntake order={{ id: current.id, number: current.number }} onClose={() => { setWindow(null); void refresh(); }} />
      ) : null}
      {shown === "service" ? (
        <Modal roomy title={`${t("orders.add_service")}: ${t("orders.order")} № ${current.number}`} onClose={() => setWindow(null)}>
          <OrderServiceAdder
            order={current}
            onDone={async () => {
              setWindow(null);
              await refresh();
            }}
          />
        </Modal>
      ) : null}
      {shown === "delivery" ? (
        <Modal wide title={`${t("orders.add_delivery")}: ${t("orders.order")} № ${current.number}`} onClose={() => setWindow(null)}>
          <NewTripForm
            orderId={current.id}
            onCreated={async () => {
              setWindow(null);
              await refresh();
            }}
          />
        </Modal>
      ) : null}
      {shown === "discounts" ? (
        <Modal roomy title={`${t("discounts.title")}: ${t("orders.order")} № ${current.number}`} onClose={() => setWindow(null)}>
          <OrderDiscountsCard orderId={current.id} editable={open} onChange={refresh} />
        </Modal>
      ) : null}
      {shown === "cancel" ? (
        <Modal centered title={`${t("orders.cancel_title")}: № ${current.number}`} onClose={() => setWindow(null)}>
          <CancelOrder
            order={current}
            onDone={async () => {
              setWindow(null);
              await refresh();
            }}
          />
        </Modal>
      ) : null}
    </div>
  );
  if (!onClose) return card;
  return (
    <CardWindow
      title={`${t("orders.order")} № ${current.number}`}
      state={stateBadge}
      tab={t("orders.order")}
      tags={<TagsLine head kind="order" id={current.id} />}
      history={
        can("history.view")
          ? { isLoading: history.isLoading, error: history.error, entries: history.data?.history ?? [], zone }
          : null
      }
      onClose={onClose}
    >
      {card}
    </CardWindow>
  );
}

/** The sums of an order one under another: charged, the discount, paid and what is left. */
function OrderTotals({ order, off }: { order: Order; off: Record<string, number> }) {
  const { t } = useTranslation();
  const entries = Object.entries(order.amounts);
  const estimated = Object.entries(order.estimated ?? {});
  if (!entries.length && !estimated.length) return null;
  return (
    <section className="card order-totals" data-testid="order-totals">
      {estimated.map(([currency, amount]) => (
        <div key={`estimated-${currency}`} className="small">
          {t("orders.estimated", { amount, currency })}
        </div>
      ))}
      {entries.map(([currency, a]) => (
        <dl key={currency}>
          <dt>{t("orders.charged")}</dt>
          <dd>{a.charged}</dd>
          {off[currency] ? (
            <>
              <dt>{t("orders.discount_total")}</dt>
              <dd>−{off[currency].toFixed(2)}</dd>
            </>
          ) : null}
          <dt>{t("orders.paid")}</dt>
          <dd>{a.paid}</dd>
          <dt className="total">{Number(a.overpaid) > 0 ? t("orders.overpaid") : t("orders.to_pay")}</dt>
          <dd className="total">
            {Number(a.overpaid) > 0 ? a.overpaid : a.to_pay} {currency}
          </dd>
        </dl>
      ))}
    </section>
  );
}

/** An order made by a booking without a client: «client not specified» (§ 12.1.8). The client
 * is found and set here; what was estimated is charged to them then (decision Р25). */
function SetClient({ order, onDone }: { order: Order; onDone: () => Promise<void> }) {
  const { t } = useTranslation();
  const company = useCompany();
  const can = useCan();
  const [open, setOpen] = useState(false);
  const set = useCommand<{ client_id: string; expected_version: number }, unknown>(
    `/c/${company.public_id}/orders/${order.id}/client`,
  );
  const mayEdit = can("order.edit") && (order.state === "open" || order.state === "preliminary");
  return (
    <>
      <span className="badge warn">{t("orders.client_missing")}</span>{" "}
      {mayEdit && !open ? (
        <button type="button" className="secondary small" style={{ padding: "4px 10px" }} onClick={() => setOpen(true)}>
          {t("orders.set_client")}
        </button>
      ) : null}
      {mayEdit && open ? (
        <ClientFinder
          onPick={async (client: Client) => {
            if ((await set.run({ client_id: client.id, expected_version: order.version })) !== null) await onDone();
          }}
        />
      ) : null}
      <ErrorMessage error={set.error} />
    </>
  );
}
