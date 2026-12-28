import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

import type { Counterparty, ItemBrief, WarehouseItem, WarehouseOptions } from "../../api/types";
import { useCommand } from "../../api/useCommand";
import { Card, ErrorMessage, Field } from "../../components/ui";
import { useCan, useCompany } from "../../layout/CompanyShell";

/** What of the document is taken as the cost of a unit; it is offered where it matters. */
const COSTS = ["document", "discounted", "with_tax", "without_tax"] as const;
type Cost = (typeof COSTS)[number];
type ReadLine = {
  name: string;
  article: string;
  barcode: string;
  unit: string;
  quantity: string | null;
  unit_cost: string | null;
  discount: string | null;
  tax_rate: string | null;
  total: string | null;
  /** The sum of the line is not its price by its quantity. */
  differs: boolean;
  /** Empty — the price is in another currency than the receipt, or was not read. */
  costs: Partial<Record<Cost, string>>;
  matched_by: "" | "supplier_article" | "barcode" | "article" | "name";
  item: ItemBrief | null;
  candidates: ItemBrief[];
};
type ReadDocument = {
  supplier_name: string;
  supplier_tax_number: string;
  supplier_id: string | null;
  buyer_name: string;
  document_date: string | null;
  document_number: string;
  currency: string;
  discount: string | null;
  delivery: string | null;
  tax: string | null;
  total: string | null;
  sums: { state: "agrees" | "differs" | "unknown"; goods: string | null; difference: string | null };
  warnings: { code: string; value: string }[];
  lines: ReadLine[];
};

/** A document of a supplier read by an outer service (customer's decision of 20.11.2026): the
 * supplier, the date and the lines are offers. A line whose item is found is added to the
 * receipt by a press; for the rest a likely item is chosen or a new one is made. Nothing gets
 * into the receipt by itself. Shown only when a service is connected. The items are looked for by
 * the articles of the chosen supplier first, the sums are compared with the final amount, and the
 * employee says which price is the cost (ТЗ § 25.9.4, stage 4). */
export function DocumentReading({
  documentId,
  receiptId,
  units,
  suppliers,
  supplierId,
  onSupplier,
  onNewSupplier,
  onDate,
  onNumber,
  onAdd,
}: {
  documentId: string;
  /** The receipt being filled in: it is not a repetition of itself. */
  receiptId?: string;
  units: WarehouseOptions["units"];
  suppliers: Counterparty[];
  supplierId: string;
  onSupplier: (id: string) => void;
  /** Opens the window of a new supplier with the name read; absent — no right to make one. */
  onNewSupplier?: (name: string) => void;
  onDate: (date: string) => void;
  onNumber: (number: string) => void;
  onAdd: (item: ItemBrief, quantity: string, unitCost: string) => void;
}) {
  const { t } = useTranslation();
  const company = useCompany();
  const can = useCan();
  const read = useCommand<Record<string, string | null>, ReadDocument>(
    `/c/${company.public_id}/warehouse/receipts/recognize`,
  );
  const create = useCommand<Record<string, unknown>, { item: WarehouseItem }>(
    `/c/${company.public_id}/warehouse/items`,
  );
  const link = useCommand<{ item_id: string; supplier_id: string; article: string }, unknown>(
    (body) => `/c/${company.public_id}/warehouse/items/${body.item_id}/supplier-articles`,
  );
  const [found, setFound] = useState<{ of: string; supplier: string; document: ReadDocument } | null>(null);
  // What the employee has done with every line: the item chosen among the likely ones, the unit
  // of a new item, and whether the line is already in the receipt.
  const [chosen, setChosen] = useState<Record<number, string>>({});
  const [unit, setUnit] = useState<Record<number, string>>({});
  const [added, setAdded] = useState<Set<number>>(new Set());
  const [remember, setRemember] = useState<Set<number>>(new Set());
  const [cost, setCost] = useState<Cost>("document");
  // Another file is another reading.
  const document = found?.of === documentId ? found.document : null;

  async function ask() {
    const result = await read.run({
      document_id: documentId,
      supplier_id: supplierId || null,
      receipt_id: receiptId ?? null,
    });
    if (result) setFound({ of: documentId, supplier: supplierId, document: result });
    return result;
  }
  async function run() {
    if (!(await ask())) return;
    setChosen({});
    setAdded(new Set());
    setRemember(new Set());
    setCost("document");
  }
  // Another supplier has other articles: the same reading is compared anew, and what the employee
  // has done with the lines stays.
  const outdated = Boolean(document) && found?.supplier !== supplierId;
  useEffect(() => {
    if (outdated) void ask();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [outdated, supplierId]);

  const costOf = (line: ReadLine) => line.costs[cost] ?? line.costs.document ?? "";
  const add = (index: number, item: ItemBrief, line: ReadLine) => {
    onAdd(item, line.quantity ?? "", costOf(line));
    setAdded((was) => new Set(was).add(index));
    // § 11.2.17: the company links the articles of a supplier by hand — by this mark.
    if (remember.has(index)) void link.run({ item_id: item.id, supplier_id: supplierId, article: line.article });
  };
  async function make(index: number, line: ReadLine) {
    const result = await create.run({ name: line.name, article: line.article, unit: unit[index] ?? "piece" });
    if (result) add(index, result.item, line);
  }

  if (!document) {
    return (
      <p>
        <button type="button" className="secondary" disabled={read.pending} onClick={() => void run()}>
          {t(read.pending ? "recognition.running" : "recognition.run")}
        </button>
        <ErrorMessage error={read.error} />
      </p>
    );
  }
  const name = document.supplier_name.toLowerCase();
  // The supplier is a counterparty (customer's decision of 20.11.2026): the one of the same name is
  // offered, else the ones alike — a name inside the other or a common word — or a new one.
  const supplier =
    suppliers.find((s) => s.id === document.supplier_id) ??
    (name ? suppliers.find((s) => s.name.trim().toLowerCase() === name) : undefined);
  const current = suppliers.find((s) => s.id === supplierId);
  const words = name.split(/[^\p{L}\p{N}]+/u).filter((w) => w.length >= 3);
  const alike = suppliers.filter((s) => {
    const other = s.name.trim().toLowerCase();
    return other.includes(name) || name.includes(other) || words.some((w) => other.includes(w));
  });
  const ready = document.lines.flatMap((line, index) => (line.item && !added.has(index) ? [{ line, index }] : []));
  const ways = COSTS.filter((way) => document.lines.some((line) => line.costs[way] !== undefined));
  const parts = (["discount", "delivery", "tax", "total"] as const).filter((part) => document[part]);
  const mayLink = Boolean(supplierId) && can("warehouse.catalog.manage");
  return (
    <Card title={t("recognition.title")}>
      {document.warnings.length || document.sums.state === "differs" ? (
        <div className="alert warn" data-testid="invoice-warnings">
          {document.sums.state === "differs" ? (
            <p>{t("recognition.sums_differ", { value: money(document.sums.difference), currency: document.currency })}</p>
          ) : null}
          {document.warnings.map((w) => (
            <p key={`${w.code}:${w.value}`}>{t(`recognition.warning_${w.code}`, { value: w.value })}</p>
          ))}
        </div>
      ) : null}
      <p className="small">
        {document.supplier_name ? (
          <>
            {t("receipts.supplier")}: <strong>{document.supplier_name}</strong>{" "}
            {current ? (
              <span className="muted">
                {t("recognition.supplier_chosen", { name: current.name })}
              </span>
            ) : supplier ? (
              <button type="button" className="link" onClick={() => onSupplier(supplier.id)}>
                {t("recognition.supplier_pick")}
              </button>
            ) : (
              <>
                <span className="muted">{t("recognition.supplier_absent")}</span>{" "}
                {alike.length ? (
                  <select
                    value=""
                    className="read-supplier"
                    aria-label={t("recognition.supplier_alike")}
                    onChange={(e) => onSupplier(e.target.value)}
                  >
                    <option value="">{t("recognition.supplier_alike")}</option>
                    {alike.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                ) : null}{" "}
                {onNewSupplier ? (
                  <button type="button" className="link" onClick={() => onNewSupplier(document.supplier_name)}>
                    {t("recognition.supplier_create")}
                  </button>
                ) : null}
              </>
            )}
            {" · "}
          </>
        ) : null}
        {document.document_date ? (
          <>
            {t("recognition.date")}: <strong>{document.document_date.split("-").reverse().join(".")}</strong>{" "}
            <button type="button" className="link" onClick={() => onDate(document.document_date ?? "")}>
              {t("recognition.date_use")}
            </button>
            {" · "}
          </>
        ) : null}
        {document.document_number ? (
          <>
            {t("recognition.number")}: <strong>{document.document_number}</strong>{" "}
            <button type="button" className="link" onClick={() => onNumber(document.document_number)}>
              {t("recognition.number_use")}
            </button>
          </>
        ) : null}
        {document.buyer_name ? ` · ${t("recognition.buyer")}: ${document.buyer_name}` : null}
      </p>
      {parts.length ? (
        <p className="small" data-testid="invoice-sums">
          {parts.map((part) => `${t(`recognition.sum_${part}`)}: ${money(document[part])}`).join(" · ")}
          {document.currency ? ` ${document.currency}` : ""}
          {document.sums.state === "agrees" ? <span className="muted"> — {t("recognition.sums_agree")}</span> : null}
        </p>
      ) : null}
      {ways.length > 1 ? (
        <Field label={t("recognition.cost")} hint={t("recognition.cost_hint")}>
          <select value={cost} onChange={(e) => setCost(e.target.value as Cost)}>
            {ways.map((way) => (
              <option key={way} value={way}>
                {t(`recognition.cost_${way}`)}
              </option>
            ))}
          </select>
        </Field>
      ) : null}
      {document.lines.length === 0 ? <p className="muted">{t("recognition.empty")}</p> : null}
      {document.lines.length ? (
        <div className="table-scroll">
          <table className="read-lines">
            <thead>
              <tr>
                <th>{t("warehouse.name")}</th>
                <th>{t("warehouse.article")}</th>
                <th>{t("recognition.quantity")}</th>
                <th>
                  {t("recognition.price")}
                  {document.currency ? `, ${document.currency}` : ""}
                </th>
                <th>{t("recognition.sum")}</th>
                <th>{t("recognition.item")}</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {document.lines.map((line, index) => {
                const picked = line.item ?? line.candidates.find((c) => c.id === chosen[index]);
                return (
                  <tr key={index}>
                    <td>{line.name}</td>
                    <td>{line.article || "—"}</td>
                    <td className="nowrap">
                      {line.quantity ? Number(line.quantity) : "—"} {line.quantity ? line.unit : ""}
                    </td>
                    <td className="nowrap">
                      {/* The price that goes into the receipt; the printed one when it is another. */}
                      {money(costOf(line) || line.unit_cost)}
                      {costOf(line) && line.unit_cost && Number(costOf(line)) !== Number(line.unit_cost) ? (
                        <div className="muted small">{t("recognition.printed", { value: money(line.unit_cost) })}</div>
                      ) : null}
                    </td>
                    <td className="nowrap">
                      {money(line.total)}
                      {line.discount ? (
                        <div className="muted small">
                          {t("recognition.sum_discount")}: {money(line.discount)}
                        </div>
                      ) : null}
                      {line.differs ? <> <span className="badge warn">{t("recognition.line_differs")}</span></> : null}
                    </td>
                    <td>
                      {line.item ? (
                        <>
                          {line.item.name}
                          {line.matched_by ? (
                            <div className="muted small">{t(`recognition.by_${line.matched_by}`)}</div>
                          ) : null}
                        </>
                      ) : (
                        <>
                          <span className="muted small">{t("recognition.not_found")}</span>
                          {line.candidates.length ? (
                            <select
                              value={chosen[index] ?? ""}
                              aria-label={t("recognition.choose")}
                              disabled={added.has(index)}
                              onChange={(e) => setChosen({ ...chosen, [index]: e.target.value })}
                            >
                              <option value="">{t("recognition.choose")}</option>
                              {line.candidates.map((c) => (
                                <option key={c.id} value={c.id}>
                                  {[c.name, c.article].filter(Boolean).join(" · ")}
                                </option>
                              ))}
                            </select>
                          ) : null}
                        </>
                      )}
                      {mayLink && line.article && line.matched_by !== "supplier_article" && !added.has(index) ? (
                        <label className="check small">
                          <input
                            type="checkbox"
                            checked={remember.has(index)}
                            onChange={(e) => {
                              const next = new Set(remember);
                              if (e.target.checked) next.add(index);
                              else next.delete(index);
                              setRemember(next);
                            }}
                          />{" "}
                          {t("recognition.remember")}
                        </label>
                      ) : null}
                    </td>
                    <td className="nowrap">
                      {added.has(index) ? (
                        <span className="muted">{t("recognition.added")}</span>
                      ) : picked ? (
                        <button type="button" className="secondary" onClick={() => add(index, picked, line)}>
                          {t("recognition.add")}
                        </button>
                      ) : (
                        <>
                          <select
                            value={unit[index] ?? "piece"}
                            aria-label={t("warehouse.unit")}
                            onChange={(e) => setUnit({ ...unit, [index]: e.target.value })}
                          >
                            {units.map((u) => (
                              <option key={u.code} value={u.code}>
                                {t(`warehouse.unit_short_${u.code}`)}
                              </option>
                            ))}
                          </select>{" "}
                          <button
                            type="button"
                            className="secondary"
                            disabled={create.pending}
                            onClick={() => void make(index, line)}
                          >
                            {t("recognition.create")}
                          </button>
                        </>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : null}
      <ErrorMessage error={create.error ?? link.error ?? read.error} />
      <div className="actions">
        {ready.length > 1 ? (
          <button
            type="button"
            onClick={() => ready.forEach(({ line, index }) => line.item && add(index, line.item, line))}
          >
            {t("recognition.add_all")}
          </button>
        ) : null}
        <button type="button" className="link" disabled={read.pending} onClick={() => void run()}>
          {t("recognition.again")}
        </button>
      </div>
    </Card>
  );
}

/** «1250.50» as «1,250.50» in the language of the browser; nothing — a dash. */
function money(value: string | null): string {
  return value ? Number(value).toLocaleString(undefined, { maximumFractionDigits: 2 }) : "—";
}
