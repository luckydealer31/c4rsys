import { useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Link, useParams } from "react-router";

import type { ApiError } from "../../api/client";
import { useApi } from "../../api/queries";
import type { CashAccount, Payment } from "../../api/types";
import { useCommand } from "../../api/useCommand";
import { CardWindow, LinkWindows } from "../../components/CardWindow";
import { Card, ErrorMessage, Field, Loading } from "../../components/ui";
import { companyPath, useCan, useCompany } from "../../layout/CompanyShell";
import { formatMoment } from "../../time";
import { useLocations } from "../settings/LocationsPage";
import { useArticleName, useArticles } from "./Articles";
import { transferBody, type TransferToRecord } from "./BankTransfers";
import { useRecordActions } from "./Corrections";
import { MakeDocument } from "../documents/Templates";
import { transferText, useCashAccounts } from "./FinancePage";

function useRefreshMoney() {
  const client = useQueryClient();
  const company = useCompany();
  return async () => {
    for (const key of ["cash-accounts", "account-records", "payments", "finance-articles"]) {
      await client.invalidateQueries({ queryKey: [key, company.public_id] });
    }
  };
}

/** A receipt or payout entered by hand, without an order (§ 17.2.2, § 17.2.7, § 17.2.9), in the
 * currency of the chosen account; exchange comes with § 17.1. The way of the operation is not
 * asked: cash or non-cash is the type of the account (decision 26.10.2026). */
export function MoneyRecordForm({
  accounts,
  bare = false,
  onDone,
  transfer,
}: {
  accounts: CashAccount[];
  /** Inside a window that has the title: the form alone. */
  bare?: boolean;
  /** After the record is posted: the window or the page of the form is left. */
  onDone?: () => void;
  /** The slip of a bank transfer the money is recorded by. */
  transfer?: TransferToRecord;
}) {
  const { t } = useTranslation();
  const can = useCan();
  const company = useCompany();
  const articles = useArticles();
  const locations = useLocations();
  const nameOf = useArticleName();
  const refresh = useRefreshMoney();
  const directions = (["in", "out"] as const).filter((d) =>
    can(d === "in" ? "finance.income.record" : "finance.payout"),
  );
  const active = accounts.filter((a) => a.state === "active");
  const empty = {
    direction: directions[0] ?? "out",
    cash_account_id: "",
    amount: transfer?.amount ?? "",
    article_id: "",
    location_id: "",
    note: transfer?.note ?? "",
  };
  const [chosen, setForm] = useState(empty);
  const record = useCommand<Record<string, unknown>, unknown>(
    `/c/${company.public_id}/money-records`,
  );
  if (!directions.length) return null;

  // The accounts may load after the form: until one is chosen, the first active one is shown.
  const first = (active.find((a) => transfer && a.currency === transfer.currency) ?? active[0])?.id ?? "";
  const form = { ...chosen, cash_account_id: chosen.cash_account_id || first };
  const account = active.find((a) => a.id === form.cash_account_id);
  const kind = form.direction === "in" ? "income" : "expense";
  const offered = (articles.data?.articles ?? []).filter(
    (a) => a.kind === kind && a.state === "active",
  );

  async function submit(event: FormEvent) {
    event.preventDefault();
    const body = {
      ...form,
      currency: account?.currency ?? "",
      location_id: form.location_id || null,
      ...transferBody(transfer),
    };
    if ((await record.run(body)) !== null) {
      setForm({ ...empty, direction: form.direction, cash_account_id: form.cash_account_id });
      await refresh();
      onDone?.();
    }
  }

  return (
    <Card title={bare ? undefined : t("money.record_title")}>
      {active.length === 0 ? (
        <p className="muted">{t("money.no_accounts")}</p>
      ) : (
        <form className="stack" onSubmit={submit}>
          {/* The operation and the article by halves; the account, the amount and the location
              by thirds; the note has a line of its own (customer's decision of 23.12.2026). */}
          <div className="row compact halves">
            <Field label={t("money.direction")}>
              <span className="pick-button">
                <select
                  value={form.direction}
                  onChange={(e) =>
                    setForm({ ...form, direction: e.target.value as "in" | "out", article_id: "" })
                  }
                >
                  {directions.map((d) => (
                    <option key={d} value={d}>
                      {t(`money.direction_${d}`)}
                    </option>
                  ))}
                </select>
              </span>
            </Field>
            <Field label={t("money.article")}>
              <span className="pick-button">
                <select
                  value={form.article_id}
                  onChange={(e) => setForm({ ...form, article_id: e.target.value })}
                >
                  <option value="">—</option>
                  {offered.map((a) => (
                    <option key={a.id} value={a.id}>
                      {nameOf(a)}
                    </option>
                  ))}
                </select>
              </span>
            </Field>
          </div>
          <div className="row compact thirds">
            <Field label={t("money.account")}>
              <span className="pick-button">
                <select
                  value={form.cash_account_id}
                  onChange={(e) => setForm({ ...form, cash_account_id: e.target.value })}
                >
                  {active.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name} · {a.currency}
                    </option>
                  ))}
                </select>
              </span>
            </Field>
            <Field label={t("payments.amount", { currency: account?.currency ?? "" })}>
              <input
                inputMode="decimal"
                value={form.amount}
                onChange={(e) => setForm({ ...form, amount: e.target.value.replace(",", ".") })}
              />
            </Field>
            <Field label={t("money.location")} info={t("money.location_hint")}>
              <span className="pick-button">
                <select
                  value={form.location_id}
                  onChange={(e) => setForm({ ...form, location_id: e.target.value })}
                >
                  <option value="">—</option>
                  {(locations.data?.locations ?? []).map((l) => (
                    <option key={l.id} value={l.id}>
                      {l.name}
                    </option>
                  ))}
                </select>
              </span>
            </Field>
          </div>
          <div className="row">
            <Field label={t("money.note")}>
              <input value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} />
            </Field>
          </div>
          <ErrorMessage error={record.error} />
          <div className="actions">
            <button
              type="submit"
              disabled={!form.amount || !form.article_id || !form.cash_account_id || record.pending}
            >
              {t(form.direction === "in" ? "money.submit_in" : "money.submit_out")}
            </button>
          </div>
        </form>
      )}
    </Card>
  );
}

const ACCOUNT_LINK = /\/c\/[^/]+\/finance\/accounts\/([0-9a-f-]{36})$/;

/** «Records» of an account opens them in a window over the list — or on a page of their own,
 * where the user has set so in the profile, as a rental and an order (customer's remark of
 * 21.12.2026). */
export function AccountWindows({ children }: { children: ReactNode }) {
  return (
    <LinkWindows pattern={ACCOUNT_LINK} render={(id, onClose) => <AccountRecordsView key={id} id={id} onClose={onClose} />}>
      {children}
    </LinkWindows>
  );
}

export function AccountRecordsPage() {
  const { id = "" } = useParams();
  return <AccountRecordsView id={id} />;
}

/** The records of an account: on their page, or — with `onClose` — in a window whose contents
 * are scrolled while the title stands still. */
function AccountRecordsView({ id, onClose }: { id: string; onClose?: () => void }) {
  const { t } = useTranslation();
  const company = useCompany();
  const accounts = useCashAccounts();
  const account = accounts.data?.cash_accounts.find((a) => a.id === id);
  const title = account ? `${account.name} · ${account.currency}` : t("money.open_records");
  const body = account ? (
    <AccountRecords account={account} />
  ) : accounts.isLoading ? (
    <Loading />
  ) : (
    <ErrorMessage error={accounts.error as ApiError} />
  );
  if (onClose) {
    return (
      <CardWindow title={title} tab={t("money.open_records")} onClose={onClose}>
        {body}
      </CardWindow>
    );
  }
  return (
    <div className="page">
      <Card title={title}>
        <div className="actions" style={{ marginTop: 0 }}>
          <Link className="button secondary" to={companyPath(company, "/finance?tab=accounts")}>
            {t("money.close")}
          </Link>
        </div>
        {body}
      </Card>
    </div>
  );
}

/** Balance and posted records of one account (§ 17.2.1); the initial balance is entered once
 * as a separate record (§ 22.1.7). */
function AccountRecords({ account }: { account: CashAccount }) {
  const { t } = useTranslation();
  const company = useCompany();
  const can = useCan();
  const articles = useArticles();
  const nameOf = useArticleName();
  const data = useApi<{ cash_account: CashAccount; records: Payment[] }>(
    ["account-records", company.public_id, account.id],
    `/c/${company.public_id}/cash-accounts/${account.id}/records`,
  );
  const articleName = new Map((articles.data?.articles ?? []).map((a) => [a.id, nameOf(a)]));
  const accounts = useCashAccounts();
  const accountName = new Map((accounts.data?.cash_accounts ?? []).map((a) => [a.id, a.name]));
  const records = data.data?.records ?? [];
  // § 18.1.6 (block 16 B): a settlement document made from one record.
  const [documentFor, setDocumentFor] = useState<string | null>(null);
  const queryClient = useQueryClient();
  // The initial balance is offered only while the account has no records at all (customer's
  // remark of 21.12.2026): after the first one there is nothing to begin from.

  return (
    <div className="stack account-records">
      {data.isLoading ? <Loading /> : null}
      {data.data ? (
        <p>
          {t("money.balance")}: <strong>{data.data.cash_account.balance} {account.currency}</strong>
        </p>
      ) : null}
      {data.data && records.length === 0 && account.state === "active" && can("finance.cash_account.manage") ? (
        <OpeningForm account={account} />
      ) : null}
      {data.data && records.length === 0 ? <p className="muted">{t("money.no_records")}</p> : null}
      {records.length ? (
        <table>
          <thead>
            <tr>
              <th>{t("rentals.number_column")}</th>
              <th>{t("payments.when")}</th>
              <th>{t("money.what")}</th>
              <th>{t("payments.amount", { currency: account.currency })}</th>
              <th>{t("money.note")}</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {records.map((r) => (
              <RecordRow
                key={r.id}
                record={r}
                what={`${t(`money.kind_${r.kind}`)}${r.article_id ? ` · ${articleName.get(r.article_id) ?? "…"}` : ""}${
                  r.transfer ? ` · ${transferText(t, r, accountName)}` : ""
                }`}
                onDocument={can("documents.create") ? () => setDocumentFor(documentFor === r.id ? null : r.id) : undefined}
              />
            ))}
          </tbody>
        </table>
      ) : null}
      {documentFor ? (
        <MakeDocument
          asked
          objectType="payment"
          objectId={documentFor}
          onDone={async () => {
            setDocumentFor(null);
            await queryClient.invalidateQueries({ queryKey: ["documents"] });
          }}
        />
      ) : null}
    </div>
  );
}

/** A record of an account: its line, and under it — across the whole list — what a button of
 * the line opens. */
function RecordRow({
  record,
  what,
  onDocument,
}: {
  record: Payment;
  what: string;
  onDocument?: () => void;
}) {
  const { t, i18n } = useTranslation();
  const company = useCompany();
  const { line, form } = useRecordActions(
    record,
    onDocument ? (
      <button type="button" className="secondary" onClick={onDocument}>
        {t("money.make_document")}
      </button>
    ) : null,
  );
  return (
    <>
      <tr>
        <td className="number-col">№ {record.number}</td>
        <td>{formatMoment(record.posted_at, company.timezone ?? "UTC", i18n.language)}</td>
        <td>{what}</td>
        <td className={record.direction === "out" ? "negative" : undefined}>
          {record.direction === "out" ? "−" : "+"}
          {record.amount}
        </td>
        <td>{record.note}</td>
        <td>{line}</td>
      </tr>
      {form ? (
        <tr className="record-form">
          <td colSpan={6}>{form}</td>
        </tr>
      ) : null}
    </>
  );
}

function OpeningForm({ account }: { account: CashAccount }) {
  const { t } = useTranslation();
  const company = useCompany();
  const refresh = useRefreshMoney();
  const [amount, setAmount] = useState("");
  const opening = useCommand<Record<string, string>, unknown>(
    `/c/${company.public_id}/cash-accounts/${account.id}/opening`,
  );

  async function submit(event: FormEvent) {
    event.preventDefault();
    if ((await opening.run({ amount, currency: account.currency })) !== null) {
      setAmount("");
      await refresh();
    }
  }

  return (
    <form className="stack" onSubmit={submit}>
      <Field label={t("money.opening")} hint={t("money.opening_hint")}>
        <input
          inputMode="decimal"
          value={amount}
          onChange={(e) => setAmount(e.target.value.replace(",", "."))}
        />
      </Field>
      <ErrorMessage error={opening.error} />
      <div className="actions">
        <button type="submit" disabled={!amount || opening.pending}>
          {t("money.opening_submit")}
        </button>
      </div>
    </form>
  );
}
