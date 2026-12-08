import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { useApi } from "../../api/queries";
import type { ItemPrices, PriceEntry, Vehicle, WarehouseItem } from "../../api/types";
import { useCommand } from "../../api/useCommand";
import { ErrorMessage, Field, Info } from "../../components/ui";
import { useCan, useCompany } from "../../layout/CompanyShell";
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
  onSave: (amount: string | null) => Promise<boolean>;
}) {
  const { t } = useTranslation();
  const [draft, setDraft] = useState<string | null>(null);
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
      <span className="small muted" style={{ flex: "0 0 auto" }}>
        {currency}
      </span>
      {draft !== null && draft !== value ? (
        <button
          type="button"
          style={{ flex: "0 0 auto" }}
          onClick={async () => {
            if (await onSave(draft.trim() === "" ? null : draft)) setDraft(null);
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
  const save = (lotId: string | null, packagingId: string | null) => async (amount: string | null) =>
    refresh(await setPrice.run({ lot_id: lotId, packaging_id: packagingId, amount }));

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
                    currency={prices.currency}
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
                        currency={prices.currency}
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

/** The own sale price of a unit (§ 11.7.4) in the line of the unit; empty — the price of the
 * item is used. */
export function AssetPrice({ item, assetId }: { item: WarehouseItem; assetId: string }) {
  const company = useCompany();
  const can = useCan();
  const client = useQueryClient();
  const base = `/c/${company.public_id}/warehouse`;
  const data = useApi<{ prices: ItemPrices }>(["warehouse-prices", company.public_id, item.id], `${base}/items/${item.id}/prices`);
  const save = useCommand<{ amount: string | null }, unknown>(`${base}/assets/${assetId}/price`, "PUT");
  const prices = data.data?.prices;
  if (!prices) return null;
  return (
    <>
      <PriceInput
        // The price the unit is sold for: its own, or the price of the item given at the receipt.
        // A price typed here becomes the own price of this unit.
        value={prices.assets.find((a) => a.id === assetId)?.sale_price ?? amountOf(prices.item_prices, null)}
        currency={prices.currency}
        disabled={!can("warehouse.price.set")}
        onSave={async (amount) => {
          if ((await save.run({ amount })) === null) return false;
          await client.invalidateQueries({ queryKey: ["warehouse-prices", company.public_id, item.id] });
          await client.invalidateQueries({ queryKey: ["warehouse-stock", company.public_id] });
          return true;
        }}
      />
      <ErrorMessage error={save.error} />
    </>
  );
}

/** What a vehicle that lies on a warehouse was bought for (customer's decision of 08.12.2026):
 * set on its page of the stock, since its card does not show its money there. It is the cost
 * of the acquisition of the vehicle (§ 21.4.2), put by the command of the garage, by who may
 * edit the vehicle. Only an own vehicle lies on a warehouse (§ 8.1.5; customer's words of
 * 08.12.2026). */
export function VehicleCost({ vehicle }: { vehicle: Vehicle }) {
  const company = useCompany();
  const can = useCan();
  const client = useQueryClient();
  const save = useCommand<Record<string, unknown>, unknown>(`/c/${company.public_id}/vehicles/${vehicle.id}/acquisition`, "PUT");
  const currency = vehicle.acquisition?.currency ?? company.main_currency ?? "";
  return (
    <>
      <PriceInput
        value={vehicle.acquisition ? String(Number(vehicle.acquisition.cost)) : ""}
        currency={currency}
        disabled={!can("vehicle.edit") || vehicle.relation !== "own" || !currency}
        onSave={async (amount) => {
          const result = await save.run({ cost: amount, currency: amount ? currency : null, expected_version: vehicle.version });
          if (result === null) return false;
          await client.invalidateQueries({ queryKey: ["vehicles", company.public_id] });
          await client.invalidateQueries({ queryKey: ["vehicle", company.public_id, vehicle.id] });
          return true;
        }}
      />
      <ErrorMessage error={save.error} />
    </>
  );
}

/** The price of a vehicle transferred to a warehouse (§ 11.7.4). */
export function VehiclePrice({ vehicleId, value }: { vehicleId: string; value: string }) {
  const company = useCompany();
  const can = useCan();
  const client = useQueryClient();
  const save = useCommand<{ amount: string | null }, unknown>(`/c/${company.public_id}/warehouse/vehicles/${vehicleId}/price`, "PUT");
  return (
    <>
      <PriceInput
        value={value}
        currency={company.main_currency ?? ""}
        disabled={!can("warehouse.price.set")}
        onSave={async (amount) => {
          const result = await save.run({ amount });
          if (result === null) return false;
          await client.invalidateQueries({ queryKey: ["warehouse-vehicle-prices", company.public_id] });
          return true;
        }}
      />
      <ErrorMessage error={save.error} />
    </>
  );
}
