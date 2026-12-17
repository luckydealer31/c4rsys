import { useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { Navigate } from "react-router";

import { useApi } from "../../api/queries";
import type { Delivery, DeliveryService } from "../../api/types";
import { useCommand } from "../../api/useCommand";
import { Card, ErrorMessage, Field, IconButton, Modal, TickCross } from "../../components/ui";
import { companyPath, useCan, useCompany } from "../../layout/CompanyShell";
import { useArticleName, useArticles } from "../finance/Articles";
import { useCashAccounts } from "../finance/FinancePage";

type Result = { delivery: Delivery };

export function useDeliveryServices(enabled = true) {
  const company = useCompany();
  return useApi<{ services: DeliveryService[] }>(
    ["delivery-services", company.public_id],
    `/c/${company.public_id}/delivery-services`,
    enabled,
  );
}

function refreshKeys() {
  return ["deliveries", "delivery", "orders", "order", "delivery-services", "cash-accounts"];
}

/** A service of the catalog or a price by hand; changing the substituted price needs its right
 * (§ 15.2.6; decision Д-5). */
export function PriceFields({
  services,
  serviceId,
  setServiceId,
  price,
  setPrice,
}: {
  services: DeliveryService[];
  serviceId: string;
  setServiceId: (v: string) => void;
  price: string;
  setPrice: (v: string) => void;
}) {
  const { t } = useTranslation();
  const company = useCompany();
  const chosen = services.find((x) => x.id === serviceId);
  return (
    <div className="row">
      <Field label={t("trips.service")}>
        <select value={serviceId} onChange={(e) => { setServiceId(e.target.value); setPrice(""); }}>
          <option value="">{t("trips.price_by_hand")}</option>
          {services
            .filter((x) => x.state === "active")
            .map((x) => (
              <option key={x.id} value={x.id}>
                {x.name} · {Number(x.price)} {x.currency}
              </option>
            ))}
        </select>
      </Field>
      <Field label={`${t("trips.price")}, ${chosen?.currency ?? company.main_currency ?? ""}`} hint={chosen ? t("trips.price_override_hint") : undefined}>
        <input inputMode="decimal" value={price} placeholder={chosen ? String(Number(chosen.price)) : ""} onChange={(e) => setPrice(e.target.value)} />
      </Field>
    </div>
  );
}

/** The paid position of a client delivery, kept apart from the operation (§ 15.2.2). */
export function TripPrice({ d }: { d: Delivery }) {
  const { t } = useTranslation();
  const company = useCompany();
  const can = useCan();
  const queryClient = useQueryClient();
  const services = useDeliveryServices(can("delivery.price"));
  const [serviceId, setServiceId] = useState(d.service_id ?? "");
  const [price, setPrice] = useState(d.price ? String(Number(d.price)) : "");
  const change = useCommand<Record<string, unknown>, Result>(`/c/${company.public_id}/deliveries/${d.id}/price`);
  async function submit(event: FormEvent) {
    event.preventDefault();
    const result = await change.run({
      expected_version: d.version,
      service_id: serviceId || null,
      price: price.trim().replace(",", ".") || null,
    });
    if (result) for (const key of refreshKeys()) await queryClient.invalidateQueries({ queryKey: [key] });
  }
  return (
    <Card title={t("trips.price_title")}>
      <p>{d.price !== null && d.price !== undefined ? `${Number(d.price)} ${d.currency ?? ""}` : t("trips.no_price")}</p>
      {can("delivery.price") && d.state !== "cancelled" ? (
        <form className="stack" onSubmit={submit}>
          <PriceFields
            services={services.data?.services ?? []}
            serviceId={serviceId}
            setServiceId={setServiceId}
            price={price}
            setPrice={setPrice}
          />
          <ErrorMessage error={change.error} />
          <div className="actions">
            <button type="submit" className="secondary" disabled={change.pending || (!serviceId && !price.trim())}>
              {t("common.save")}
            </button>
          </div>
        </form>
      ) : null}
    </Card>
  );
}

type Expense = NonNullable<Delivery["expenses"]>[number];

/** One expense of a trip; entered by mistake, it is cancelled here by the opposite record of the
 * finance, with a reason (§ 17.2.11; customer's remark of 14.12.2026) — by the bin, the tick
 * and the cross (customer's remark of 16.12.2026). */
function ExpenseLine({
  expense: e,
  article,
  asking,
  busy,
  setAsking,
  onDone,
}: {
  expense: Expense;
  article: string;
  /** The reason of the cancellation is asked: the card then offers nothing else. */
  asking: boolean;
  /** Another action of the card is open: the cancellation is not offered meanwhile. */
  busy: boolean;
  setAsking: (asking: boolean) => void;
  onDone: () => Promise<void>;
}) {
  const { t } = useTranslation();
  const company = useCompany();
  const can = useCan();
  const [reason, setReason] = useState("");
  const reverse = useCommand<Record<string, string>, unknown>(`/c/${company.public_id}/money-records/${e.money_movement_id}/reverse`);
  return (
    <div className={`small trip-expense-line${e.reversed ? " reversed" : ""}`}>
      <span>
        № {e.number} · {Number(e.amount)} {e.currency} · {article}
        {e.note ? ` · ${e.note}` : ""}
      </span>
      {e.reversed ? <span className="badge">{t("trips.expense_cancelled")}</span> : null}
      {!e.reversed && !asking && !busy && can("finance.correct") ? (
        <IconButton icon="trash" label={t("trips.expense_cancel")} onClick={() => setAsking(true)} />
      ) : null}
      {asking ? (
        <div className="row">
          <Field label={t("trips.reason")}>
            <input autoFocus value={reason} onChange={(event) => setReason(event.target.value)} />
          </Field>
          <TickCross
            confirm={t("common.confirm")}
            cancel={t("common.cancel")}
            disabled={reverse.pending || !reason.trim()}
            onConfirm={() =>
              void reverse.run({ reason }).then(async (done) => {
                if (!done) return;
                setAsking(false);
                await onDone();
              })
            }
            onCancel={() => setAsking(false)}
          />
          <ErrorMessage error={reverse.error} />
        </div>
      ) : null}
    </div>
  );
}

/** Actual expenses of the company on the trip: payouts with an expense article (§ 15.2.3;
 * decision Д-6). */
export function TripExpenses({ d, mayAdd }: { d: Delivery; mayAdd: boolean }) {
  const { t } = useTranslation();
  const company = useCompany();
  const can = useCan();
  const queryClient = useQueryClient();
  const accounts = useCashAccounts();
  const articles = useArticles();
  const articleName = useArticleName();
  const [accountId, setAccountId] = useState("");
  const [articleId, setArticleId] = useState("");
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  // The fields of a new expense appear by the button (customer's remark of 14.12.2026).
  const [adding, setAdding] = useState(false);
  // While an expense is being cancelled, a new one is not offered: first the cancellation is
  // confirmed or left (customer's remark of 16.12.2026).
  const [cancelling, setCancelling] = useState<string | null>(null);
  const add = useCommand<Record<string, unknown>, Result>(`/c/${company.public_id}/deliveries/${d.id}/expenses`);
  const account = (accounts.data?.cash_accounts ?? []).find((a) => a.id === accountId);
  const names = new Map((articles.data?.articles ?? []).map((a) => [a.id, articleName(a)]));
  async function submit(event: FormEvent) {
    event.preventDefault();
    const result = await add.run({
      cash_account_id: accountId,
      article_id: articleId,
      amount: amount.trim().replace(",", "."),
      currency: account?.currency,
      note,
    });
    if (result) {
      setAmount("");
      setNote("");
      setAdding(false);
      for (const key of refreshKeys()) await queryClient.invalidateQueries({ queryKey: [key] });
    }
  }
  const items = d.expenses ?? [];
  return (
    <Card title={t("trips.expenses")}>
      {items.length === 0 ? <p className="muted">{t("trips.no_expenses")}</p> : null}
      {items.map((e) => (
        <ExpenseLine
          key={e.id}
          expense={e}
          article={e.article_id ? (names.get(e.article_id) ?? "") : ""}
          asking={cancelling === e.id}
          // Where an expense is not added, one is not cancelled either: a finished trip — only
          // while it is edited, a cancelled or annulled one — not at all (customer's decision
          // of 17.12.2026).
          busy={!mayAdd || adding || (cancelling !== null && cancelling !== e.id)}
          setAsking={(asking) => setCancelling(asking ? e.id : null)}
          onDone={async () => {
            for (const key of refreshKeys()) await queryClient.invalidateQueries({ queryKey: [key] });
          }}
        />
      ))}
      {can("finance.payout") && mayAdd && !adding && !cancelling ? (
        <div className="actions">
          <button type="button" className="secondary small" onClick={() => setAdding(true)}>
            {t("common.add")}
          </button>
        </div>
      ) : null}
      {can("finance.payout") && mayAdd && adding ? (
        <form className="row trip-expense" onSubmit={submit}>
          <Field label={t("trips.account")}>
            <select value={accountId} onChange={(e) => setAccountId(e.target.value)}>
              <option value="">—</option>
              {(accounts.data?.cash_accounts ?? [])
                .filter((a) => a.state === "active")
                .map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name} · {a.currency}
                  </option>
                ))}
            </select>
          </Field>
          <Field label={t("trips.article")}>
            <select value={articleId} onChange={(e) => setArticleId(e.target.value)}>
              <option value="">—</option>
              {(articles.data?.articles ?? [])
                .filter((a) => a.kind === "expense" && a.state === "active")
                .map((a) => (
                  <option key={a.id} value={a.id}>
                    {articleName(a)}
                  </option>
                ))}
            </select>
          </Field>
          <Field label={`${t("trips.amount")}${account ? `, ${account.currency}` : ""}`}>
            <input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
          </Field>
          <Field label={t("trips.comment")}>
            <input value={note} onChange={(e) => setNote(e.target.value)} />
          </Field>
          <TickCross
            submit
            confirm={t("trips.add_expense")}
            cancel={t("common.cancel")}
            disabled={add.pending || !accountId || !articleId || !amount.trim()}
            onCancel={() => setAdding(false)}
          />
          <ErrorMessage error={add.error} />
        </form>
      ) : null}
    </Card>
  );
}

/** The catalog of delivery services lives in «Tariffs and services» of the rental, on a tab of
 * its own (customer's decision of 14.12.2026); the old address leads there. */
export function DeliveryServicesPage() {
  const company = useCompany();
  return <Navigate to={companyPath(company, "/rentals?tab=catalog&list=delivery")} replace />;
}

/** A delivery service in a window: its name and base price (§ 15.2.6); a new one, or an existing
 * one — changed, sent to the archive or brought back. Read only without the right. */
export function DeliveryServiceWindow({ service, onClose }: { service: DeliveryService | null; onClose: () => void }) {
  const { t } = useTranslation();
  const company = useCompany();
  const may = useCan()("delivery.catalog");
  const queryClient = useQueryClient();
  const [name, setName] = useState(service?.name ?? "");
  const [price, setPrice] = useState(service ? String(Number(service.price)) : "");
  const create = useCommand<Record<string, unknown>, { service: DeliveryService }>(`/c/${company.public_id}/delivery-services`);
  const change = useCommand<Record<string, unknown>, { service: DeliveryService }>(
    `/c/${company.public_id}/delivery-services/${service?.id ?? ""}`,
    "PATCH",
  );
  const archived = service?.state === "archived";
  const amount = price.trim().replace(",", ".");
  async function done(result: unknown) {
    if (!result) return;
    await queryClient.invalidateQueries({ queryKey: ["delivery-services"] });
    onClose();
  }
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!service) return done(await create.run({ name, price: amount }));
    await done(await change.run({ name, price: amount, expected_version: service.version }));
  }
  const pending = create.pending || change.pending;
  return (
    <Modal title={service ? service.name : t("trips.new_service")} onClose={onClose} centered>
      <form className="stack" onSubmit={submit}>
        <Field label={t("tariffs.name")}>
          <input value={name} disabled={!may} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label={`${t("trips.price")}, ${service?.currency ?? company.main_currency ?? ""}`}>
          <input inputMode="decimal" value={price} disabled={!may} onChange={(e) => setPrice(e.target.value)} />
        </Field>
        <ErrorMessage error={create.error ?? change.error} />
        {may ? (
          <div className="actions">
            <button type="submit" disabled={pending || !name.trim() || !amount}>
              {service ? t("common.save") : t("trips.add_service")}
            </button>
            {service ? (
              <button
                type="button"
                className="secondary"
                disabled={pending}
                onClick={() => void change.run({ archived: !archived, expected_version: service.version }).then(done)}
              >
                {archived ? t("service.restore") : t("service.archive")}
              </button>
            ) : null}
          </div>
        ) : null}
      </form>
    </Modal>
  );
}
