import { useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { Link, useSearchParams } from "react-router";

import { api } from "../../api/client";
import { useApi } from "../../api/queries";
import type { AccountsTotal, CashAccount, Client, Payment } from "../../api/types";
import { useCommand } from "../../api/useCommand";
import { PeriodControl, useStoredDates } from "../../components/PeriodControl";
import { Card, ErrorMessage, Field, IconButton, Loading, Modal, SortArrow } from "../../components/ui";
import { useCardsInWindow } from "../../components/kept";
import { useRestOfScreen } from "../settings/EmployeesPage";
import { companyPath, useCan, useCompany } from "../../layout/CompanyShell";
import { FinanceTabs } from "../../layout/CompanyTabs";
import { InSubBar, SubBar } from "../../layout/SubBar";
import { currencies, formatMoment, toLocalInput } from "../../time";
import { CurrencyPicker } from "../../components/CurrencyPicker";
import { clientName } from "../clients/ClientsPage";
import { useOrders } from "../orders/OrdersPage";
import { ClientFinder } from "../rentals/IssuePage";
import { BankTransfers, useBankTransfers, type TransferToRecord } from "./BankTransfers";
import { Articles, useArticleName, useArticles } from "./Articles";
import { RelinkAllocation } from "./Corrections";
import { CashReceipt, usePayments } from "./CashReceipt";
import { ExpenseDrafts } from "./ExpenseDrafts";
import { AccountWindows, MoneyRecordForm } from "./MoneyRecords";
import { SectionSearch } from "../search/SearchPage";
import { Settlements } from "./Settlements";
import { TransferForm } from "./Transfers";

export function useCashAccounts() {
  const company = useCompany();
  return useApi<{ cash_accounts: CashAccount[]; total?: AccountsTotal }>(
    ["cash-accounts", company.public_id],
    `/c/${company.public_id}/cash-accounts`,
  );
}

type Tab = "money" | "settlements" | "accounts" | "articles" | "drafts";
const TABS: Tab[] = ["money", "settlements", "accounts", "articles", "drafts"];

/** Finance (ТЗ гл. 17): money records — client payments and manual receipts and payouts; cash
 * desks and accounts with their balances (§ 17.2.1, § 17.2.5, § 22.1.7); income and expense
 * articles (§ 17.2.8). The list comes first; what is done in the section is opened by the
 * buttons in the column on the right (customer's decision of 11.11.2026). */
export function FinancePage() {
  const { t } = useTranslation();
  const company = useCompany();
  const can = useCan();
  const accounts = useCashAccounts();
  const slips = useBankTransfers().data?.transfers.length ?? 0;
  const [params, setParams] = useSearchParams();
  const tab: Tab = TABS.find((key) => key === params.get("tab")) ?? "money";
  // What a button of the payments opens — a payment of a client, a receipt or a payout, a
  // transfer — stands in a window over the list, which stays in its place; or on a page of its
  // own, where the user has set so in the profile (customer's remark of 21.12.2026).
  const doing = params.get("do") ?? "";
  const inWindow = useCardsInWindow();
  const open = (action: string) =>
    setParams(Object.fromEntries(Object.entries({ tab: tab === "money" ? "" : tab, do: action }).filter(([, v]) => v)));
  const active = (accounts.data?.cash_accounts ?? []).filter((a) => a.state === "active");
  // [allowed, action or path, label]; a path starts with «/».
  const actions: [boolean, string, string][] =
    tab === "money"
      ? [
          [can("finance.payment.receive"), "receive", t("payments.receive_title")],
          [can("finance.income.record") || can("finance.payout"), "record", t("money.record_title")],
          [can("finance.transfer") && active.length >= 2, "transfer", t("money.transfer_title")],
          [true, "bank", slips ? t("bank_transfers.title_count", { n: slips }) : t("bank_transfers.title")],
        ]
      : tab === "accounts"
        ? [[can("finance.cash_account.manage"), "/finance/accounts/new", t("cash.create_button")]]
        : tab === "articles"
          ? [[can("finance.article.manage"), "article", t("finance_articles.add")]]
          : [];
  const allowed = actions.filter(([may]) => may);
  // The search of the section stands in the line of its tabs, on every tab, and nothing else
  // stands there; the buttons stand below (customer's decisions of 13.12.2026).
  const moneyForm =
    tab !== "money" ? null : doing === "receive" && can("finance.payment.receive") ? (
      <ClientReceipt bare={inWindow} onDone={() => open("")} />
    ) : doing === "record" ? (
      <MoneyRecordForm bare={inWindow} accounts={accounts.data?.cash_accounts ?? []} onDone={() => open("")} />
    ) : doing === "transfer" ? (
      <TransferForm bare={inWindow} accounts={accounts.data?.cash_accounts ?? []} onDone={() => open("")} />
    ) : doing === "bank" ? (
      <BankTransfers accounts={accounts.data?.cash_accounts ?? []} />
    ) : null;
  const q = params.get("q") ?? "";
  if (moneyForm && !inWindow) {
    return (
      <div className="page">
        <div className="actions" style={{ marginTop: 0, marginBottom: 12 }}>
          <button type="button" className="secondary" onClick={() => open("")}>
            {t("money.close")}
          </button>
        </div>
        {moneyForm}
      </div>
    );
  }
  const search = (text: string) => {
    const next = new URLSearchParams(params);
    if (text) next.set("q", text);
    else next.delete("q");
    setParams(next);
  };
  return (
    <div className="page full">
      <h1 className="sr-only">{t("nav.finance")}</h1>
      <div className="under-tabs">
        <div>
      <FinanceTabs
        current={tab}
        end={
          <div className="section-end">
            <SectionSearch compact value={q} onSearch={search} />
          </div>
        }
      />
      <SubBar
        end={allowed.length ? (
        <div className="section-actions" role="group" aria-label={t("vehicles.actions_title")}>
          {allowed.map(([, action, label]) =>
            action.startsWith("/") ? (
              <Link key={action} className="button secondary" to={companyPath(company, action)}>
                {label}
              </Link>
            ) : (
              <button
                key={action}
                type="button"
                className="secondary"
                aria-pressed={doing === action}
                onClick={() => open(doing === action ? "" : action)}
              >
                {label}
              </button>
            ),
          )}
        </div>
      ) : null}
      >
      {tab === "money" ? (
        <>
          <PaymentsList />
          {moneyForm ? (
            <Modal roomy title={allowed.find(([, action]) => action === doing)?.[2] ?? ""} onClose={() => open("")}>
              <div className="plain-cards">{moneyForm}</div>
            </Modal>
          ) : null}
        </>
      ) : null}
      {/* The common balance is not of the list: it stands apart, in the line of the button
          «Create» (customer's remark of 20.12.2026). */}
      {tab === "accounts" ? (
        <InSubBar>
          <div className="list-bar total-bar">
            {accounts.data?.total ? (
              <TotalLine total={accounts.data.total} main />
            ) : (
              <p className="total-line" data-testid="accounts-total">
                {/* No accounts yet: there is no balance, the currency alone. */}
                {company.main_currency ? <strong>{company.main_currency}</strong> : <span className="muted">{t("money.main_currency_none")}</span>}
                <MainCurrency />
              </p>
            )}
          </div>
        </InSubBar>
      ) : null}
      {tab === "accounts" ? <CashAccountsEditor creation={false} q={q} /> : null}
      {tab === "settlements" ? <Settlements q={q} /> : null}
      {tab === "drafts" ? <ExpenseDrafts accounts={accounts.data?.cash_accounts ?? []} q={q} /> : null}
      {tab === "articles" ? <Articles adding={doing === "article"} onAdded={() => open("")} q={q} /> : null}
      </SubBar>
        </div>
      </div>
    </div>
  );
}

/** Receipt outside an order card: the client, then one of the client's open orders or none. */
export function ClientReceipt({
  bare,
  onDone,
  transfer,
}: {
  bare: boolean;
  onDone: () => void;
  /** The slip of a bank transfer the money is recorded by. */
  transfer?: TransferToRecord;
}) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const company = useCompany();
  const orders = useOrders();
  const [client, setClient] = useState<Client | null>(null);
  const [orderId, setOrderId] = useState("");
  const open = (orders.data?.orders ?? []).filter(
    (o) => o.client_id === client?.id && (o.state === "open" || o.state === "ready_to_close"),
  );
  const order = open.find((o) => o.id === orderId) ?? null;

  async function refresh() {
    for (const key of [["payments", company.public_id], ["orders", company.public_id]]) {
      await queryClient.invalidateQueries({ queryKey: key });
    }
    onDone();
  }

  // The order stands in one line with the account and the amount.
  const orderField = (
    <Field label={t("payments.order")}>
      <span className="pick-button">
        <select value={orderId} onChange={(e) => setOrderId(e.target.value)}>
          <option value="">{t("payments.without_order")}</option>
          {open.map((o) => (
            <option key={o.id} value={o.id}>
              № {o.number}
            </option>
          ))}
        </select>
      </span>
    </Field>
  );

  return (
    <>
      <Card title={bare ? undefined : t("payments.receive_title")}>
        {client ? (
          <p>
            <strong>{clientName(client)}</strong>{" "}
            <button type="button" className="secondary small" onClick={() => setClient(null)}>
              {t("rentals.change_client")}
            </button>
          </p>
        ) : (
          <ClientFinder onPick={setClient} />
        )}
      </Card>
      {client ? <CashReceipt bare={bare} key={`${client.id}-${orderId}`} clientId={client.id} order={order} onDone={refresh} lead={orderField} transfer={transfer} /> : null}
    </>
  );
}

function PaymentsList() {
  const { t, i18n } = useTranslation();
  const company = useCompany();
  const [params] = useSearchParams();
  const q = params.get("q") ?? "";
  const payments = usePayments(q);
  const accounts = useCashAccounts();
  const orders = useOrders();
  const accountName = new Map((accounts.data?.cash_accounts ?? []).map((a) => [a.id, a.name]));
  const orderNumber = new Map((orders.data?.orders ?? []).map((o) => [o.id, o.number]));
  const articles = useArticles();
  const nameOf = useArticleName();
  const articleName = new Map((articles.data?.articles ?? []).map((a) => [a.id, nameOf(a)]));
  // Filters of the list (decision of 11.11.2026): dates, account, article. A day is counted in
  // the time zone of the company, as the list shows it.
  // The account and the article are chosen first, one of each, by buttons of the look of the
  // currency of the balance; the days stand after them in the calendar of the rentals and the
  // trips — alone until a day is chosen — and are kept between the visits (customer's remarks
  // of 21.12.2026).
  const [from, to, setDates] = useStoredDates(`c4r.dates.${company.public_id}.money`);
  const [account, setAccount] = useState("");
  const [article, setArticle] = useState("");
  const zone = company.timezone ?? "UTC";
  const today = toLocalInput(new Date(), zone).slice(0, 10);
  // A record that is not posted yet has no day and passes the filter of dates.
  const dayOf = (moment: string | null) =>
    moment ? new Intl.DateTimeFormat("en-CA", { timeZone: zone }).format(new Date(moment)) : "";
  const items = (payments.data?.payments ?? []).filter(
    (p) =>
      (!from || !p.posted_at || dayOf(p.posted_at) >= from) &&
      (!to || !p.posted_at || dayOf(p.posted_at) <= to) &&
      (!account || p.cash_account_id === account) &&
      (!article || p.article_id === article),
  );
  const [box, height] = useRestOfScreen(`${items.length}`, 104, 120);
  return (
    <>
      {/* The tab names the list, so the card has no name; the choices stand in the line of the
          buttons, and only the list is scrolled under them. An account or an article not chosen
          leaves its button empty, and the list of the button begins with a dash (customer's
          remarks of 21.12.2026). */}
      <InSubBar>
      <div className="list-bar money-bar">
        <span className="pick-button">
          <select className={account ? undefined : "unset"} value={account} onChange={(e) => setAccount(e.target.value)} aria-label={t("payments.account")}>
            <option value="">—</option>
            {(accounts.data?.cash_accounts ?? []).map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </select>
        </span>
        <span className="pick-button">
          <select className={article ? undefined : "unset"} value={article} onChange={(e) => setArticle(e.target.value)} aria-label={t("money.article")}>
            <option value="">—</option>
            {(articles.data?.articles ?? []).map((a) => (
              <option key={a.id} value={a.id}>
                {nameOf(a)}
              </option>
            ))}
          </select>
        </span>
        <PeriodControl from={from} to={to} today={today} onDates={setDates} />
      </div>
      </InSubBar>
      <Card>
      {payments.isLoading ? <Loading /> : null}
      {!payments.isLoading && items.length === 0 ? <p className="muted">{t("payments.none")}</p> : null}
      {items.length ? (
        <div className="scroll-window" data-testid="payments-window" ref={box} style={{ maxHeight: height }}>
        <table>
          <thead>
            <tr>
              <th>{t("rentals.number_column")}</th>
              <th>{t("payments.when")}</th>
              <th>{t("payments.account")}</th>
              <th>{t("payments.amount", { currency: "" })}</th>
              <th>{t("money.purpose")}</th>
            </tr>
          </thead>
          <tbody>
            {items.map((p) => (
              <tr key={p.id}>
                <td>№ {p.number}</td>
                <td>{formatMoment(p.posted_at, company.timezone ?? "UTC", i18n.language)}</td>
                <td>{accountName.get(p.cash_account_id) ?? "—"}</td>
                <td>
                  {p.direction === "out" ? "−" : ""}
                  {p.amount} {p.currency}
                </td>
                <td>
                  {p.kind !== "payment"
                    ? [
                        t(`money.kind_${p.kind}`),
                        p.article_id ? articleName.get(p.article_id) : null,
                        transferText(t, p, accountName),
                        p.note,
                      ]
                        .filter(Boolean)
                        .join(" · ")
                    : p.allocations.length
                    ? p.allocations.map((a) => (
                        <div key={a.id}>
                          <Link to={companyPath(company, `/orders/${a.order_id}`)}>
                            № {orderNumber.get(a.order_id) ?? "…"}
                          </Link>{" "}
                          {a.state === "cancelled" ? <s> · {a.amount}</s> : <> · {a.amount}</>}
                          {a.settled_amount
                            ? ` → ${a.settled_amount} ${a.settled_currency} · ${t("money.rate_applied", { rate: Number(a.applied_rate) })}`
                            : ""}
                          {a.state === "active" ? <RelinkAllocation record={p} allocationId={a.id} /> : null}
                        </div>
                      ))
                    : t("payments.unallocated")}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        </div>
      ) : null}
      </Card>
    </>
  );
}

type AccountSort = "name" | "type" | "currency";

/** `creation` keeps the form of a new account under the list — the setup wizard uses it; in
 * «Finance» an account is created step by step from the button of the column. */
export function CashAccountsEditor({ creation = true, q = "" }: { creation?: boolean; q?: string }) {
  const { t } = useTranslation();
  const can = useCan();
  const accounts = useCashAccounts();
  // The search of the section: by the name (agent's choice, not confirmed).
  const needle = q.trim().toLowerCase();
  const found = (accounts.data?.cash_accounts ?? []).filter((a) => !needle || a.name.toLowerCase().includes(needle));
  // A press on the head of «Name», «Type» or «Currency» puts the list in the alphabet, the next
  // press turns it over; nothing is chosen there (customer's remark of 21.12.2026). The type is
  // ordered by its shown name. Until a head is pressed the list stands as it came.
  const [sort, setSort] = useState<{ by: AccountSort; desc: boolean } | null>(null);
  const shown = (a: CashAccount, by: AccountSort) => (by === "type" ? t(`cash.type_${a.type}`) : a[by]);
  const list = sort
    ? [...found].sort((a, b) => shown(a, sort.by).localeCompare(shown(b, sort.by)) * (sort.desc ? -1 : 1))
    : found;
  const sortHead = (by: AccountSort, label: string) => {
    const mine = sort?.by === by;
    return (
      <th aria-sort={mine ? (sort.desc ? "descending" : "ascending") : undefined}>
        <button
          type="button"
          className="link number-sort moment-sort"
          onClick={() => setSort({ by, desc: mine ? !sort.desc : false })}
        >
          <span>{label}</span>
          {mine ? <SortArrow down={sort.desc} /> : null}
        </button>
      </th>
    );
  };
  const withBalance = list.some((a) => a.balance !== undefined);
  return (
    <AccountWindows>
      {/* On the tab «Cash desks and accounts» the name is not said twice, and the common balance
          stands above the list: the currency, then the balance in it (customer's remarks of
          20.12.2026). The setup of the company has no such tab, the card keeps its name there. */}
      <Card title={creation ? t("cash.title") : undefined}>
        {accounts.isLoading ? <Loading /> : null}
        {creation && accounts.data?.total ? <TotalLine total={accounts.data.total} /> : null}
        {accounts.data?.cash_accounts.length === 0 ? (
          <p className="muted">{t("cash.none")}</p>
        ) : (
          <table className="accounts-table">
            <thead>
              <tr>
                {sortHead("name", t("cash.name"))}
                {sortHead("type", t("cash.type"))}
                {sortHead("currency", t("cash.currency"))}
                {withBalance ? <th className="amount-cell">{t("money.balance")}</th> : null}
                <th />
              </tr>
            </thead>
            <tbody>
              {list.map((account) => (
                <AccountRow
                  key={account.id}
                  account={account}
                  editable={can("finance.cash_account.manage")}
                  withBalance={withBalance}
                  records={account.balance !== undefined}
                />
              ))}
            </tbody>
          </table>
        )}
      </Card>
      {creation && can("finance.cash_account.manage") ? <CreateAccount /> : null}
    </AccountWindows>
  );
}

/** The other side of a transfer: account, its amount and the applied rate (§ 17.1.6). */
export function transferText(
  t: (key: string, options?: Record<string, unknown>) => string,
  record: Payment,
  accountName: Map<string, string>,
): string {
  const transfer = record.transfer;
  if (!transfer) return "";
  const text = t(record.direction === "out" ? "money.transfer_to_account" : "money.transfer_from_account", {
    account: accountName.get(transfer.other_account_id) ?? "…",
    amount: transfer.other_amount,
    currency: transfer.other_currency,
  });
  return transfer.other_currency === record.currency
    ? text
    : `${text} · ${t("money.rate_applied", { rate: Number(transfer.applied_rate) })}`;
}

/** The common balance in the main currency by the current rates; the accounts keep their own
 * currencies (§ 17.1.2, § 17.1.5). Accounts without a rate are named and left out. */
function TotalLine({ total, main = false }: { total: AccountsTotal; main?: boolean }) {
  const { t, i18n } = useTranslation();
  const company = useCompany();
  // The balance is shown in the main currency of the company and in no other: there is no
  // choice of a currency here, the main one is changed by the pencil (customer's decision of
  // 30.12.2026).
  return (
    <div className="stack" data-testid="accounts-total">
      <p className="total-line">
        <span>
          {t("money.total_balance")}: <strong>{total.amount} {total.currency}</strong>
        </span>
        {main ? <MainCurrency /> : null}
        {total.rates_at ? (
          <span className="muted small">
            {t("money.rate_at", { time: formatMoment(total.rates_at, company.timezone ?? "UTC", i18n.language) })}
          </span>
        ) : null}
      </p>
      {total.stale ? <p className="alert error">{t("rates.stale")}</p> : null}
      {total.missing.length ? (
        <p className="alert error">{t("money.total_missing", { currencies: total.missing.join(", ") })}</p>
      ) : null}
    </div>
  );
}

/** The main currency of the company is set here, beside the balance, not in the card of the
 * company (customer's decision of 30.12.2026): the balance with its currency, and a pencil at
 * it for who may change it — no caption (customer's remark of 30.12.2026). The choice at the
 * left of the balance only shows the balance in another currency. */
function MainCurrency() {
  const { t } = useTranslation();
  const can = useCan();
  const [open, setOpen] = useState(false);
  if (!can("company.settings")) return null;
  return (
    <span className="main-currency" data-testid="main-currency">
      <IconButton icon="edit" label={t("money.main_currency_change")} tip onClick={() => setOpen(true)} />
      {open ? <MainCurrencyWindow onClose={() => setOpen(false)} /> : null}
    </span>
  );
}

function MainCurrencyWindow({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const company = useCompany();
  const client = useQueryClient();
  const [value, setValue] = useState(company.main_currency ?? "");
  const save = useCommand<Record<string, unknown>, unknown>(`/c/${company.public_id}`, "PATCH");
  const [offer, setOffer] = useState<StockRevaluation | null>(null);
  async function submit(event: FormEvent) {
    event.preventDefault();
    if ((await save.run({ main_currency: value, expected_version: company.version })) === null) return;
    await client.invalidateQueries({ queryKey: ["company", company.public_id] });
    await client.invalidateQueries({ queryKey: ["cash-accounts", company.public_id] });
    await client.invalidateQueries({ queryKey: ["readiness", company.public_id] });
    // The costs of the stock written in another currency: a recalculation is offered, and
    // refused, they stay as they are (customer's decision of 30.12.2026). Without the
    // warehouse, or without the right to see it, there is nothing to offer.
    const kept = await api<StockRevaluation>(`/c/${company.public_id}/warehouse/stock-revaluation`).catch(() => null);
    if (kept && kept.pending.length > 0) setOffer(kept);
    else onClose();
  }
  if (offer) return <RevaluationOffer offer={offer} onClose={onClose} />;
  return (
    // One line names the window: «Main currency: THB», with the explanation under the «i»
    // beside it — no second caption and no text under the list (customer's remark of
    // 30.12.2026).
    <Modal title={`${t("money.main_currency")}: ${value || "—"}`} info={t("money.main_currency_warning")} onClose={onClose}>
      <form className="stack" onSubmit={submit}>
        <CurrencyPicker value={value} onChange={setValue} label={t("money.main_currency")} />
        <ErrorMessage error={save.error} />
        <div className="actions">
          <button type="submit" disabled={save.pending || !value || value === company.main_currency}>
            {t("common.save")}
          </button>
          <button type="button" className="secondary" onClick={onClose}>
            {t("common.cancel")}
          </button>
        </div>
      </form>
    </Modal>
  );
}

type StockRevaluation = {
  main_currency: string;
  pending: { currency: string; units: number; lots: number; rate: string | null }[];
};

/** After the main currency is changed: what of the stock is written in another currency, the
 * rate of now, and the choice — to recalculate or to leave it as it is. Receipts and other
 * documents keep their amounts either way. */
function RevaluationOffer({ offer, onClose }: { offer: StockRevaluation; onClose: () => void }) {
  const { t } = useTranslation();
  const company = useCompany();
  const client = useQueryClient();
  const run = useCommand<Record<string, never>, unknown>(`/c/${company.public_id}/warehouse/stock-revaluation`);
  const possible = offer.pending.some((row) => row.rate !== null);
  async function recalculate() {
    if ((await run.run({})) === null) return;
    await client.invalidateQueries({ queryKey: ["warehouse-stock", company.public_id] });
    onClose();
  }
  return (
    <Modal title={t("money.revalue_title")} info={t("money.revalue_hint")} onClose={onClose}>
      <div className="stack" data-testid="revalue-offer">
        {offer.pending.map((row) => (
          <p key={row.currency} className="revalue-row">
            {t("money.revalue_row", { currency: row.currency, units: row.units, lots: row.lots })}
            {" · "}
            {row.rate !== null ? (
              `1 ${row.currency} = ${row.rate} ${offer.main_currency}`
            ) : (
              <span className="muted">{t("money.revalue_no_rate")}</span>
            )}
          </p>
        ))}
        <ErrorMessage error={run.error} />
        <div className="actions">
          {possible ? (
            <button type="button" disabled={run.pending} onClick={() => void recalculate()}>
              {t("money.revalue_do")}
            </button>
          ) : null}
          <button type="button" className="secondary" onClick={onClose}>
            {t("money.revalue_keep")}
          </button>
        </div>
      </div>
    </Modal>
  );
}

function useRefresh() {
  const client = useQueryClient();
  const company = useCompany();
  return async () => {
    await client.invalidateQueries({ queryKey: ["cash-accounts", company.public_id] });
    // The setup wizard shows readiness from the same data (§ 22.1.12).
    await client.invalidateQueries({ queryKey: ["readiness", company.public_id] });
  };
}

function AccountRow({
  account,
  editable,
  withBalance,
  records,
}: {
  account: CashAccount;
  editable: boolean;
  withBalance: boolean;
  /** The records of the account may be opened: in a window or on their page, as the user has
   * set in the profile (customer's remark of 21.12.2026). */
  records: boolean;
}) {
  const { t } = useTranslation();
  const company = useCompany();
  const refresh = useRefresh();
  // The name is only shown; it is changed after «Edit» (decision of 11.11.2026).
  const [name, setName] = useState(account.name);
  const [editing, setEditing] = useState(false);
  const rename = useCommand<Record<string, unknown>, unknown>(
    `/c/${company.public_id}/cash-accounts/${account.id}`,
    "PATCH",
  );
  const archive = useCommand<Record<string, unknown>, unknown>(
    `/c/${company.public_id}/cash-accounts/${account.id}/archive`,
  );

  return (
    <tr>
      {/* The pencil stands by the name — the name is all that is changed; pressed, it gives the
          field of the name and, beside it, «To the archive», «Save» and «Cancel» (customer's
          decision of 23.12.2026, in place of the pencil at the end of the line). */}
      <td>
        <div className="name-edit">
          {editing ? (
            <input autoFocus value={name} aria-label={t("cash.name")} onChange={(e) => setName(e.target.value)} />
          ) : (
            <span>{account.name}</span>
          )}
          {account.state === "archived" || !editable ? null : editing ? (
            <>
              <button
                type="button"
                className="secondary small records-link"
                onClick={async () => {
                  if ((await archive.run({ expected_version: account.version })) !== null) {
                    setEditing(false);
                    await refresh();
                  }
                }}
              >
                {t("cash.archive")}
              </button>
              <IconButton
                icon="check"
                primary
                label={t("common.save")}
                disabled={name === account.name || !name.trim()}
                onClick={async () => {
                  if ((await rename.run({ name, expected_version: account.version })) !== null) {
                    setEditing(false);
                    await refresh();
                  }
                }}
              />
              <IconButton
                icon="close"
                label={t("common.cancel")}
                onClick={() => {
                  // What the editing was answered with goes with it (customer's remark of
                  // 21.12.2026: the refusal to archive stayed in the line).
                  rename.clearError();
                  archive.clearError();
                  setName(account.name);
                  setEditing(false);
                }}
              />
            </>
          ) : (
            <IconButton icon="edit" label={t("common.edit")} onClick={() => setEditing(true)} />
          )}
        </div>
        <ErrorMessage error={rename.error ?? archive.error} />
      </td>
      <td>{t(`cash.type_${account.type}`)}</td>
      <td>{account.currency}</td>
      {withBalance ? <td className="amount-cell">{account.balance ?? "—"}</td> : null}
      <td>
        <div className="row-actions">
          {account.state === "archived" ? <span className="badge">{t("cash.archived")}</span> : null}
          {records ? (
            <Link className="button secondary small records-link" to={companyPath(company, `/finance/accounts/${account.id}`)}>
              {t("money.open_records")}
            </Link>
          ) : null}
        </div>
      </td>
    </tr>
  );
}

function CreateAccount() {
  const { t } = useTranslation();
  const company = useCompany();
  const refresh = useRefresh();
  const [form, setForm] = useState({
    name: "",
    type: "cash",
    currency: company.main_currency ?? "",
  });
  const create = useCommand<Record<string, string>, unknown>(`/c/${company.public_id}/cash-accounts`);

  async function submit(event: FormEvent) {
    event.preventDefault();
    const body: Record<string, string> = { name: form.name, type: form.type, currency: form.currency };
    if ((await create.run(body)) !== null) {
      setForm({ ...form, name: "" });
      await refresh();
    }
  }

  return (
    <Card title={t("cash.create_title")}>
      <form className="stack" onSubmit={submit}>
        <div className="row">
          <Field label={t("cash.name")}>
            <input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
          </Field>
          <Field label={t("cash.type")}>
            <select value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value })}>
              <option value="cash">{t("cash.type_cash")}</option>
              <option value="bank">{t("cash.type_bank")}</option>
            </select>
          </Field>
          <Field label={t("cash.currency")} hint={t("cash.currency_hint")}>
            <select
              value={form.currency}
              onChange={(e) => setForm({ ...form, currency: e.target.value })}
            >
              <option value="">—</option>
              {currencies().map((code) => (
                <option key={code} value={code}>
                  {code}
                </option>
              ))}
            </select>
          </Field>
        </div>
        <ErrorMessage error={create.error} />
        <div className="actions">
          <button type="submit" disabled={!form.name.trim() || create.pending}>
            {t("cash.create")}
          </button>
        </div>
      </form>
    </Card>
  );
}
