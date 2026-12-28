import { useQueryClient } from "@tanstack/react-query";
import { Fragment, useState } from "react";
import { useTranslation } from "react-i18next";

import { ApiError, uploadPages } from "../../api/client";
import { useApi } from "../../api/queries";
import type { CashAccount } from "../../api/types";
import { useCommand } from "../../api/useCommand";
import { ErrorMessage, Info, Loading } from "../../components/ui";
import { useCan, useCompany } from "../../layout/CompanyShell";
import { formatMoment } from "../../time";
import { ClientReceipt } from "./FinancePage";
import { useDay } from "../vehicles/VehicleDocuments";
import { MoneyRecordForm } from "./MoneyRecords";

export type BankTransfer = {
  id: string;
  own: boolean;
  author: string;
  file_id: string;
  operation: string;
  bank: string;
  sender: string;
  receiver: string;
  amount: string | null;
  currency: string;
  fee: string | null;
  paid_on: string | null;
  paid_at: string;
  operation_id: string;
  requisites: string;
  purpose: string;
  shown_status: string;
  created_at: string;
  repeats: { state: "waiting" | "confirmed"; created_at: string; record_number: number | null }[];
};

/** What a form of money takes from the slip it is recorded by. */
export type TransferToRecord = {
  id: string;
  amount: string;
  currency: string;
  note: string;
  /** Said by the employee: a slip of the same operation is recorded, and this is another one. */
  not_a_repeat: boolean;
};

export function transferBody(transfer: TransferToRecord | undefined) {
  return transfer ? { bank_transfer_id: transfer.id, not_a_repeat: transfer.not_a_repeat } : {};
}

type Made = {
  id: string | null;
  refusal: { code: string; params: Record<string, unknown> } | null;
  repeated: { state: string; record_number: number | null } | null;
};

export function useBankTransfers() {
  const company = useCompany();
  return useApi<{ transfers: BankTransfer[] }>(
    ["bank-transfers", company.public_id],
    `/c/${company.public_id}/bank-transfers`,
  );
}

/** Slips of bank transfers (ТЗ § 25.9.4, stage 4): a picture is read and waits here. It changes no
 * money, whatever status it shows: an employee compares it with the account and records the money
 * by the usual form, and the slip is closed with the record. */
export function BankTransfers({ accounts }: { accounts: CashAccount[] }) {
  const { t } = useTranslation();
  const company = useCompany();
  const client = useQueryClient();
  const transfers = useBankTransfers();
  const add = useCommand<{ file_id: string }, Made>(`/c/${company.public_id}/bank-transfers`);
  const [uploading, setUploading] = useState(false);
  const [refused, setRefused] = useState<ApiError | null>(null);
  const [made, setMade] = useState<Made | null>(null);
  const refresh = () => client.invalidateQueries({ queryKey: ["bank-transfers", company.public_id] });

  async function slip(files: File[]) {
    setRefused(null);
    setMade(null);
    setUploading(true);
    let id = "";
    try {
      id = (await uploadPages("bank_transfer", files)).id;
    } catch (error) {
      if (error instanceof ApiError) setRefused(error);
      return;
    } finally {
      setUploading(false);
    }
    const result = await add.run({ file_id: id });
    if (result !== null) {
      setMade(result);
      await refresh();
    }
  }

  if (!transfers.data) return transfers.error ? <ErrorMessage error={transfers.error as ApiError} /> : <Loading />;
  const busy = uploading || add.pending;
  return (
    <div className="stack">
      <p className="small muted">
        {t(transfers.data.transfers.length ? "bank_transfers.waiting" : "bank_transfers.empty")}{" "}
        <Info text={t("bank_transfers.hint")} />
      </p>
      <div className="actions" style={{ marginTop: 0 }}>
        <label className={`button secondary${busy ? " disabled" : ""}`}>
          {t(busy ? "bank_transfers.reading" : "bank_transfers.add")}
          <input
            type="file"
            hidden
            multiple
            aria-label={t("bank_transfers.add")}
            accept="image/png,image/jpeg,image/webp,application/pdf"
            disabled={busy}
            onChange={(e) => {
              const files = [...(e.target.files ?? [])];
              e.target.value = "";
              if (files.length) void slip(files);
            }}
          />
        </label>
      </div>
      <ErrorMessage error={refused ?? add.error} />
      {made?.refusal ? (
        <div className="alert warn" role="status">
          {t("bank_transfers.unread")} {t(`errors.${made.refusal.code.toLowerCase()}`, made.refusal.params)}
        </div>
      ) : null}
      {made?.repeated ? (
        <div className="alert warn" role="status">
          {made.repeated.record_number
            ? t("bank_transfers.same_recorded", { number: made.repeated.record_number })
            : t("bank_transfers.same_waiting")}
        </div>
      ) : null}
      {transfers.data.transfers.map((transfer) => (
        <TransferCard key={transfer.id} transfer={transfer} accounts={accounts} onChanged={refresh} />
      ))}
    </div>
  );
}

function TransferCard({
  transfer,
  accounts,
  onChanged,
}: {
  transfer: BankTransfer;
  accounts: CashAccount[];
  onChanged: () => Promise<void>;
}) {
  const { t, i18n } = useTranslation();
  const company = useCompany();
  const can = useCan();
  const day = useDay();
  const [form, setForm] = useState<"client" | "other" | null>(null);
  const [another, setAnother] = useState(false);
  const remove = useCommand<Record<string, never>, unknown>(
    `/c/${company.public_id}/bank-transfers/${transfer.id}`,
    "DELETE",
  );
  const recorded = transfer.repeats.find((other) => other.state === "confirmed");
  const waiting = transfer.repeats.some((other) => other.state === "waiting");
  const money = transfer.amount ? `${transfer.amount} ${transfer.currency}`.trim() : "";
  const facts: [string, string][] = [
    ["operation", transfer.operation],
    ["bank", transfer.bank],
    ["sender", transfer.sender],
    ["receiver", transfer.receiver],
    ["fee", transfer.fee ? `${transfer.fee} ${transfer.currency}`.trim() : ""],
    ["when", [transfer.paid_on ? day(transfer.paid_on) : "", transfer.paid_at].filter(Boolean).join(" ")],
    ["operation_id", transfer.operation_id],
    ["requisites", transfer.requisites],
    ["purpose", transfer.purpose],
    ["shown_status", transfer.shown_status],
  ];
  const shown = facts.filter(([, value]) => value);
  const given: TransferToRecord = {
    id: transfer.id,
    amount: transfer.amount ?? "",
    currency: transfer.currency,
    note: [transfer.operation_id, transfer.paid_on ? day(transfer.paid_on) : "", transfer.sender, transfer.purpose].filter(Boolean).join(" · ").slice(0, 500),
    not_a_repeat: another,
  };
  const ways = [
    can("finance.payment.receive") ? (["client", t("bank_transfers.from_client")] as const) : null,
    can("finance.income.record") || can("finance.payout") ? (["other", t("bank_transfers.other")] as const) : null,
  ].filter((way) => way !== null);
  const done = async () => {
    setForm(null);
    await onChanged();
  };
  return (
    <section className="card bank-transfer" data-testid="bank-transfer">
      <p>
        <strong>{money || t("bank_transfers.no_amount")}</strong>
        {" · "}
        <a href={`/api/files/${transfer.file_id}`} target="_blank" rel="noreferrer">
          {t("bank_transfers.picture")}
        </a>
        <span className="muted">
          {" · "}
          {formatMoment(transfer.created_at, company.timezone ?? "UTC", i18n.language)}
          {transfer.own ? "" : ` · ${t("drafts.author", { name: transfer.author })}`}
        </span>
      </p>
      {shown.length ? (
        <dl className="facts">
          {shown.map(([name, value]) => (
            <Fragment key={name}>
              <dt>{t(`bank_transfers.fact_${name}`)}</dt>
              <dd>{value}</dd>
            </Fragment>
          ))}
        </dl>
      ) : (
        <p className="muted">{t("bank_transfers.nothing_read")}</p>
      )}
      {transfer.shown_status ? <p className="small muted">{t("bank_transfers.status_proves_nothing")}</p> : null}
      {recorded ? (
        <div className="alert warn">
          <p>{t("bank_transfers.repeat_recorded", { number: recorded.record_number })}</p>
          {ways.length ? (
            <label className="check">
              <input type="checkbox" checked={another} onChange={(e) => setAnother(e.target.checked)} />
              {t("bank_transfers.not_a_repeat")}
            </label>
          ) : null}
        </div>
      ) : waiting ? (
        <div className="alert warn">{t("bank_transfers.repeat_waiting")}</div>
      ) : null}
      {ways.length === 0 ? <p className="small muted">{t("bank_transfers.no_right")}</p> : null}
      <ErrorMessage error={remove.error} />
      <div className="actions">
        {ways.map(([way, label]) => (
          <button
            key={way}
            type="button"
            className="secondary"
            aria-pressed={form === way}
            disabled={Boolean(recorded) && !another}
            onClick={() => setForm(form === way ? null : way)}
          >
            {label}
          </button>
        ))}
        <button
          type="button"
          className="link"
          disabled={remove.pending}
          onClick={async () => {
            if ((await remove.run({})) !== null) await onChanged();
          }}
        >
          {t("bank_transfers.remove")}
        </button>
      </div>
      {form ? <p className="small muted">{t("bank_transfers.compare")}</p> : null}
      {form === "client" ? <ClientReceipt bare transfer={given} onDone={() => void done()} /> : null}
      {form === "other" ? <MoneyRecordForm bare accounts={accounts} transfer={given} onDone={() => void done()} /> : null}
    </section>
  );
}
