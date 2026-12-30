import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { useApi } from "../../api/queries";
import type { ItemPrices, PriceEntry, WarehouseItem } from "../../api/types";
import { useCommand } from "../../api/useCommand";
import { ErrorMessage, Field, Info } from "../../components/ui";
import { useCan, useCompany } from "../../layout/CompanyShell";
import { currencies } from "../../time";
import { useQuantity } from "./Stock";

/** Forms that have a price: loose sale of the base unit (a piece for pieces) and each active
 * packaging — independent prices (§ 11.7.5). */
function useForms(item: WarehouseItem) {
  const { t } = useTranslation();
  const quantity = useQuantity();
  const unit = t(`warehouse.unit_short_${item.unit}`);
  return [
    { packaging_id: null as string | null, label: item.accounting === "batch" ? t("prices.loose", { unit }) : t("prices.piece") },
    ...item.packagings
      .filter((p) => p.state === "active")
      .map((p) => ({ packaging_id: p.id as string | null, label: t("prices.pack", { size: quantity(p.quantity, item.unit), name: p.name }) })),
  ];
}

function amountOf(entries: PriceEntry[], packagingId: string | null) {
  return entries.find((e) => e.packaging_id === packagingId)?.amount ?? "";
}

/** A price is shown in the currency it was set in; one not set yet — in the main currency of
 * the company, which a new price takes (customer's decision of 30.12.2026). */
function currencyOf(entries: PriceEntry[], packagingId: string | null, main: string) {
  return entries.find((e) => e.packaging_id === packagingId)?.currency ?? main;
}

/** One price with its own input; empty clears it. */
function PriceInput({
  value,
  currency,
  disabled,
  onSave,
}: {
  value: string;
  currency: string;
  disabled: boolean;
  onSave: (amount: string | null, currency?: string) => Promise<boolean>;
}) {
  const { t } = useTranslation();
  const [draft, setDraft] = useState<string | null>(null);
  // A new price is offered in the main currency, and another may be chosen for it; a price
  // that is set stays in its currency (customer's decision of 30.12.2026).
  const [chosen, setChosen] = useState(currency);
  const fresh = !value && !disabled;
  const shown = draft ?? value;
  return (
    <span className="price-input">
      <input
        inputMode="decimal"
        style={{ width: 120 }}
        value={shown}
        disabled={disabled}
        placeholder={t("prices.not_set")}
        onChange={(e) => setDraft(e.target.value)}
      />
      {fresh ? (
        <select className="price-currency" aria-label={t("prices.currency")} value={chosen} onChange={(e) => setChosen(e.target.value)}>
          {currencies().map((code) => (
            <option key={code} value={code}>
              {code}
            </option>
          ))}
        </select>
      ) : (
        <span className="small muted" style={{ flex: "0 0 auto" }}>
          {currency}
        </span>
      )}
      {draft !== null && draft !== value ? (
        <button
          type="button"
          style={{ flex: "0 0 auto" }}
          onClick={async () => {
            if (await onSave(draft.trim() === "" ? null : draft, fresh ? chosen : undefined)) setDraft(null);
          }}
        >
          {t("common.save")}
        </button>
      ) : null}
    </span>
  );
}

/** Selling prices of an item (§ 11.7.4–11.7.6): by the item or by lots for a material, the
 * price of a piece and own prices of units for pieces. */
export function PricesCard({ item }: { item: WarehouseItem }) {
  const { t } = useTranslation();
  const company = useCompany();
  const can = useCan();
  const client = useQueryClient();
  const forms = useForms(item);
  const base = `/c/${company.public_id}/warehouse`;
  const data = useApi<{ prices: ItemPrices }>(["warehouse-prices", company.public_id, item.id], `${base}/items/${item.id}/prices`);
  const setPrice = useCommand<Record<string, unknown>, unknown>(`${base}/items/${item.id}/price`, "PUT");
  const setMode = useCommand<Record<string, unknown>, unknown>(`${base}/items/${item.id}/price-mode`);
  const [newPrices, setNewPrices] = useState<Record<string, string>>({});
  const prices = data.data?.prices;
  if (!prices) return null;
  const editable = can("warehouse.price.set");
  const refresh = async (result: unknown) => {
    if (result === null) return false;
    await client.invalidateQueries({ queryKey: ["warehouse-prices", company.public_id, item.id] });
    await client.invalidateQueries({ queryKey: ["warehouse-stock", company.public_id] });
    return true;
  };
  const save = (lotId: string | null, packagingId: string | null) => async (amount: string | null, currency?: string) =>
    refresh(await setPrice.run({ lot_id: lotId, packaging_id: packagingId, amount, ...(currency ? { currency } : {}) }));

  return (
    <section className="card">
      <h2>
        {t("prices.title")} <Info text={t("prices.snapshot_hint")} />
      </h2>
      {item.accounting === "batch" ? (
        <p>
          {t("prices.mode")}: <strong>{t(`prices.mode_${prices.mode}`)}</strong>
        </p>
      ) : null}
      {prices.mode === "item" ? (
        <table className="fit">
          <tbody>
            {forms.map((form) => (
              <tr key={form.packaging_id ?? "loose"}>
                <td>{form.label}</td>
                <td>
                  <PriceInput
                    value={amountOf(prices.item_prices, form.packaging_id)}
                    currency={currencyOf(prices.item_prices, form.packaging_id, prices.currency)}
                    disabled={!editable}
                    onSave={save(null, form.packaging_id)}
                  />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        prices.lots.map((lot) => (
          <div key={lot.id} className="line-card">
            <h3>{lot.public_id}</h3>
            <table className="fit">
              <tbody>
                {forms.map((form) => (
                  <tr key={form.packaging_id ?? "loose"}>
                    <td>{form.label}</td>
                    <td>
                      <PriceInput
                        value={amountOf(lot.prices, form.packaging_id)}
                        currency={currencyOf(lot.prices, form.packaging_id, prices.currency)}
                        disabled={!editable}
                        onSave={save(lot.id, form.packaging_id)}
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ))
      )}
      {item.accounting === "batch" && can("warehouse.price.policy") ? (
        <div className="line-card">
          {prices.mode === "item" ? (
            <>
              <p className="small">{t("prices.to_lots_hint")}</p>
              <button type="button" className="secondary" disabled={setMode.pending} onClick={async () => void refresh(await setMode.run({ mode: "lot" }))}>
                {t("prices.to_lots")}
              </button>
            </>
          ) : (
            <>
              <p className="small">{t("prices.to_item_hint")}</p>
              {forms.map((form) => (
                <Field key={form.packaging_id ?? "loose"} label={form.label}>
                  <input
                    inputMode="decimal"
                    value={newPrices[form.packaging_id ?? ""] ?? ""}
                    onChange={(e) => setNewPrices({ ...newPrices, [form.packaging_id ?? ""]: e.target.value })}
                  />
                </Field>
              ))}
              <button
                type="button"
                className="secondary"
                disabled={setMode.pending}
                onClick={async () => {
                  const given = Object.entries(newPrices)
                    .filter(([, amount]) => amount.trim() !== "")
                    .map(([packaging, amount]) => ({ packaging_id: packaging || null, amount }));
                  if (await refresh(await setMode.run({ mode: "item", prices: given }))) setNewPrices({});
                }}
              >
                {t("prices.to_item")}
              </button>
            </>
          )}
        </div>
      ) : null}
      <ErrorMessage error={setPrice.error ?? setMode.error} />
    </section>
  );
}

/** The sale price of a unit (§ 11.7.4) in the line of the unit, to read: its own, or the price
 * of the item given at the receipt. It is changed for the marked units — one or several — by
 * the button over the list, not in the line (customer's decision of 08.12.2026). */
export function AssetPrice({ item, assetId }: { item: WarehouseItem; assetId: string }) {
  const { t } = useTranslation();
  const company = useCompany();
  const data = useApi<{ prices: ItemPrices }>(
    ["warehouse-prices", company.public_id, item.id],
    `/c/${company.public_id}/warehouse/items/${item.id}/prices`,
  );
  const prices = data.data?.prices;
  if (!prices) return null;
  const own = prices.assets.find((a) => a.id === assetId);
  const value = own?.sale_price ?? amountOf(prices.item_prices, null);
  const currency = (own?.sale_price ? own.currency : null) ?? currencyOf(prices.item_prices, null, prices.currency);
  return (
    <span className="price-shown">{value ? `${value} ${currency}` : <span className="muted">{t("prices.not_set")}</span>}</span>
  );
}
