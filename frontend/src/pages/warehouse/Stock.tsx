import { useQueryClient } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Link, useLocation, useNavigate, useParams } from "react-router";

import { useApi } from "../../api/queries";
import type { Counterparty, ItemPrices, ItemStock, StockRow, Storage, SupplierArticle, Vehicle, WarehouseItem } from "../../api/types";
import { useCommand } from "../../api/useCommand";
import { Icon } from "../../components/icons";
import { MultiPick } from "../../components/MultiPick";
import { Card, ErrorMessage, Field, Info, Loading, Modal } from "../../components/ui";
import { companyPath, useCan, useCompany } from "../../layout/CompanyShell";
import { InSubBar } from "../../layout/SubBar";
import { RowTags, useTagsOf } from "../tags/Tags";
import { useVehicles } from "../vehicles/VehiclesPage";
import { useCategoryLabel } from "./Categories";
import { NEW_KINDS, OFFERED_KINDS, RIGHT, useReasonName, useReasons, useWarehouses } from "./Operations";
import { PlaceSelect } from "./Places";
import { ToOrderModal, ToServiceModal } from "./SendTo";
import { serviceLocations } from "../service/hooks";
import { useLocations } from "../settings/LocationsPage";

import { AssetPrice, PricesCard } from "./Prices";
import { currencies } from "../../time";

/** A quantity with the short unit; trailing zeros of hundredths are dropped. */
export function useQuantity() {
  const { t } = useTranslation();
  return (value: string | number, unit: string) => `${Number(value)} ${t(`warehouse.unit_short_${unit}`)}`;
}

/** An amount, or «Cost not given» when it is unknown (§ 11.2.6). */
export function useMoney() {
  const { t } = useTranslation();
  return (value: string | null, currency: string) =>
    value === null ? t("receipts.cost_not_given") : `${value} ${currency}`;
}

export function parseTags(text: string): string[] {
  return [...new Set(text.split(",").map((tag) => tag.trim()).filter(Boolean))];
}

/** Stock of the company (§ 11.1.1, § 11.1.10; customer's decisions of 20.11.2026). Two views:
 * by items — one list, a row per item with its whole quantity and the warehouses it lies on;
 * by warehouses — warehouse by warehouse, each with what lies on it (all of them, or the
 * ones chosen); the same item is then repeated under every warehouse that has it. The main columns stand first; the arrow at the end of the heading opens the
 * rest and the table is then scrolled sideways. A double press on a row — or its name — opens
 * the card of the item in the stock (customer's decision of 21.11.2026).
 * The vehicles put on a warehouse as stock stand below. */
const VIEWS = ["items", "places"] as const;
type View = (typeof VIEWS)[number];
const VIEW_KEY = "c4r.stock.view";
function storedView(): View {
  try {
    return window.localStorage.getItem(VIEW_KEY) === "places" ? "places" : "items";
  } catch {
    return "items";
  }
}

export function StockList({ q: query = "" }: { q?: string }) {
  const { t, i18n } = useTranslation();
  const company = useCompany();
  const can = useCan();
  const quantity = useQuantity();
  // The warehouses chosen; none — all of them.
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const [more, setMore] = useState(false);
  const navigate = useNavigate();
  const cardOf = (id: string, place: string) =>
    companyPath(company, `/warehouse/stock/${id}${place ? `?place=${place}` : ""}`);
  // The items chosen in the view by items; none — all of them.
  const [items, setItems] = useState<Set<string>>(new Set());
  // The view is remembered in the browser: it is a habit of the employee, not a filter.
  const [view, setView] = useState<View>(storedView);
  const tagsOf = useTagsOf("item");
  const vehicleTagsOf = useTagsOf("vehicle");
  const categoryLabel = useCategoryLabel();
  const regions = new Intl.DisplayNames([i18n.language], { type: "region" });
  // «100 THB», or «100–150 THB» when the units differ; empty when nothing is known.
  const range = (low: string | null, high: string | null, currency: string) =>
    low === null || high === null
      ? ""
      : Number(low) === Number(high)
        ? `${Number(low)} ${currency}`
        : `${Number(low)}–${Number(high)} ${currency}`;
  const rows = useApi<{ stock: StockRow[] }>(
    ["warehouse-stock", company.public_id, query],
    `/c/${company.public_id}/warehouse/stock?q=${encodeURIComponent(query)}`,
    can("warehouse.view"),
  );
  const storages = useApi<{ storages: Storage[] }>(
    ["warehouse-storages", company.public_id],
    `/c/${company.public_id}/warehouse/storages`,
    can("warehouse.view"),
  );
  const vehicles = useVehicles();
  if (!can("warehouse.view")) return <p className="muted">{t("warehouse.no_access")}</p>;
  const places = storages.data?.storages ?? [];
  const all = rows.data?.stock ?? [];
  /** What lies on one warehouse: its own quantity and place tags. */
  const on = (place: string) =>
    all.flatMap((row) => {
      const here = row.places.find((p) => p.context_id === place);
      return here && Number(here.quantity) > 0 ? [{ ...row, quantity: here.quantity, unit_id: here.unit_id ?? null, tags: here.tags, places: [here] }] : [];
    });
  const picked = view === "places" && chosen.size > 0;
  // The vehicles that lie on a warehouse stand in the same list as the items (customer's remark
  // of 07.12.2026); the search looks in their name, identifier and plate.
  const asked = query.trim().toLowerCase();
  const stored = (vehicles.data?.vehicles ?? []).filter(
    (v) =>
      v.storage &&
      (!picked || chosen.has(v.storage.context_id)) &&
      (!asked || [v.name, v.vehicle_id, v.characteristics.plate].some((text) => text.toLowerCase().includes(asked))),
  );
  const placeName = (id: string) => places.find((p) => p.context_id === id)?.location_name ?? "";

  const table = (stock: StockRow[], withPlaces: boolean, place = "", cars: Vehicle[] = []) => (
    <div className="table-scroll">
      <table className={`stock-table${more ? " wide" : ""}`}>
        <thead>
          <tr>
            <th className="c-name">{t("warehouse.name")}</th>
            <th className="c-article">{t("warehouse.article")}</th>
            <th className="c-desc">{t("warehouse.model_characteristic")}</th>
            <th className="c-cat">{t("stock.category")}</th>
            <th className="c-place">{t("stock.tags")}</th>
            <th className="c-rest">{t("stock.rest")}</th>
            {withPlaces ? <th className="c-wh">{t("stock.warehouses")}</th> : null}
            {more ? (
              <>
                <th>{t("warehouse.manufacturer")}</th>
                <th>{t("warehouse.country")}</th>
                <th>{t("stock.units")}</th>
                <th>{t("stock.cost")}</th>
                <th>{t("stock.retail")}</th>
                <th>{t("warehouse.attr_originality")}</th>
                <th>{t("warehouse.attr_condition")}</th>
                <th>{t("tags.title")}</th>
                <th>{t("warehouse.comment")}</th>
              </>
            ) : null}
            {/* The rest of the columns are opened here, at the end of the heading. */}
            <th className="more-col">
              <button
                type="button"
                className="icon-button"
                aria-expanded={more}
                aria-label={t(more ? "stock.less_columns" : "stock.more_columns")}
                title={t(more ? "stock.less_columns" : "stock.more_columns")}
                onClick={() => setMore(!more)}
              >
                {more ? "‹" : "›"}
              </button>
            </th>
          </tr>
        </thead>
        <tbody>
          {stock.map((row) => (
            <tr key={row.item.id} className="opens" onDoubleClick={() => void navigate(cardOf(row.item.id, place))}>
              <td>
                <Link to={cardOf(row.item.id, place)}>{row.item.name}</Link>
                {/* The only unit or lot is named by its own identifier. */}
                {row.unit_id ? <div className="muted small">{row.unit_id}</div> : null}
              </td>
              <td>{row.item.article || "—"}</td>
              <td className="small">{row.item.model_characteristic || "—"}</td>
              <td className="small">{categoryLabel(row.item.part_category, row.item.part_subcategory) || "—"}</td>
              <td className="small">{row.tags.join(", ") || "—"}</td>
              <td className="nowrap">
                {quantity(row.quantity, row.item.unit)}
                {row.below_minimum ? (
                  <span className="badge warn" style={{ marginLeft: 6 }}>
                    {t("prices.below_minimum")}
                  </span>
                ) : null}
              </td>
              {withPlaces ? <td className="small">{row.places.map((p) => p.location_name).join(", ")}</td> : null}
              {more ? (
                <>
                  <td>{row.item.manufacturer_name || "—"}</td>
                  <td>
                    {row.item.country
                      ? (regions.of(row.item.country) ?? row.item.country)
                      : row.item.country_other || "—"}
                  </td>
                  <td>{row.units}</td>
                  <td className="nowrap">
                    {range(row.cost_min, row.cost_max, row.currency) || (row.cost_unknown ? t("receipts.cost_not_given") : "—")}
                  </td>
                  <td className="nowrap">
                    {row.price
                      ? `${Number(row.price)} ${row.price_currency}`
                      : range(row.unit_price_min, row.unit_price_max, row.currency) || "—"}
                  </td>
                  <td>{row.item.originality ? t(`warehouse.value_${row.item.originality}`) : "—"}</td>
                  <td>{row.item.condition ? t(`warehouse.value_${row.item.condition}`) : "—"}</td>
                  <td>
                    <RowTags tags={tagsOf(row.item.id)} />
                  </td>
                  <td className="small">{row.item.comment || "—"}</td>
                </>
              ) : null}
              <td className="more-col" />
            </tr>
          ))}
          {cars.map((v) => {
            // A vehicle on a warehouse is a unit of the stock: its line opens its page of the
            // stock, as the line of an item does (customer's decision of 08.12.2026).
            const card = companyPath(company, `/warehouse/stock/vehicle/${v.id}`);
            const made = v.characteristics.manufacture_country ?? "";
            return (
              <tr key={v.id} className="opens" data-testid="stock-vehicle" onDoubleClick={() => void navigate(card)}>
                <td>
                  <Link to={card}>{v.name}</Link>
                  <div className="muted small">{v.vehicle_id}</div>
                </td>
                <td>—</td>
                <td className="small">{v.characteristics.model_name || "—"}</td>
                <td className="small">{t("stock.category_vehicle")}</td>
                <td className="small">—</td>
                <td className="nowrap">{quantity(1, "piece")}</td>
                {withPlaces ? <td className="small">{placeName(v.storage?.context_id ?? "")}</td> : null}
                {more ? (
                  <>
                    <td>{v.characteristics.make_name || "—"}</td>
                    <td>{/^[A-Z]{2}$/.test(made) ? (regions.of(made) ?? made) : made || "—"}</td>
                    <td>1</td>
                    <td className="nowrap">{v.acquisition ? `${Number(v.acquisition.cost)} ${v.acquisition.currency}` : "—"}</td>
                    <td>
                      <StoredPrice vehicleId={v.id} />
                    </td>
                    <td>—</td>
                    <td>—</td>
                    <td>
                      <RowTags tags={vehicleTagsOf(v.id)} />
                    </td>
                    <td className="small">—</td>
                  </>
                ) : null}
                <td className="more-col" />
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );

  // The chosen warehouses in the order of their list, each with what lies on it.
  const blocks = places
    .filter((p) => !picked || chosen.has(p.context_id))
    .map((p) => ({ place: p, stock: on(p.context_id) }));
  return (
    <>
      {/* The filters of the stock stand in the line under the tabs, not in the table (customer's
          remark of 23.12.2026). */}
      <InSubBar>
        <div className="list-bar">
          {places.length > 1 ? (
            <div className="segmented" role="group" aria-label={t("stock.view")}>
              {VIEWS.map((key) => (
                <button
                  key={key}
                  type="button"
                  aria-pressed={view === key}
                  onClick={() => {
                    setView(key);
                    try {
                      window.localStorage.setItem(VIEW_KEY, key);
                    } catch {
                      // The view is then kept until the page is left.
                    }
                  }}
                >
                  {t(`stock.view_${key}`)}
                </button>
              ))}
            </div>
          ) : null}
          {/* By items the same part of several manufacturers is picked out of the list and
              compared (customer's decision of 20.11.2026). */}
          {view === "items" || places.length < 2 ? (
            <MultiPick
              options={all.map((row) => ({
                id: row.item.id,
                name: [row.item.name, row.item.article].filter(Boolean).join(" · "),
              }))}
              chosen={items}
              onChange={setItems}
              label={t("stock.item")}
              all={t("stock.all_items")}
              count={(n) => t("stock.items_count", { count: n })}
              search={t("stock.item_search")}
            />
          ) : null}
          {places.length > 1 && view === "places" ? (
            <MultiPick
              options={places.map((p) => ({ id: p.context_id, name: p.location_name }))}
              chosen={chosen}
              onChange={setChosen}
              label={t("stock.warehouse")}
              all={t("stock.all_warehouses")}
              count={(n) => t("stock.warehouses_count", { count: n })}
            />
          ) : null}
        </div>
      </InSubBar>
      <Card>
        {rows.isLoading ? <Loading /> : null}
        {view === "items" || places.length < 2 ? (
          <>
            {rows.data && all.length === 0 && stored.length === 0 ? <p className="muted">{t("stock.empty")}</p> : null}
            {/* Vehicles are not items of the list above: with items picked out they are not shown. */}
            {all.length || stored.length
              ? table(items.size ? all.filter((row) => items.has(row.item.id)) : all, true, "", items.size ? [] : stored)
              : null}
          </>
        ) : (
          blocks.map(({ place, stock }) => {
            const cars = stored.filter((v) => v.storage?.context_id === place.context_id);
            return (
              <section key={place.context_id} className="stock-block" aria-label={place.location_name}>
                <h3>{place.location_name}</h3>
                {rows.data && stock.length + cars.length === 0 ? <p className="muted">{t("stock.empty_here")}</p> : null}
                {stock.length + cars.length ? table(stock, false, place.context_id, cars) : null}
              </section>
            );
          })
        )}
      </Card>
    </>
  );
}

/** What the warehouse keeps about the vehicles that lie on it: the sale price (§ 8.1.5) and the
 * storage place (customer's decision of 08.12.2026). */
function useStoredVehicles() {
  const company = useCompany();
  return useApi<{ prices: Record<string, string | null>; currencies?: Record<string, string>; places: Record<string, string> }>(
    ["warehouse-vehicle-prices", company.public_id],
    `/c/${company.public_id}/warehouse/vehicle-prices`,
  );
}

/** The sale price of a vehicle that lies on a warehouse, to read: it is changed by the button
 * over the marked line of its page of the stock (customer's decision of 08.12.2026). */
function StoredPrice({ vehicleId }: { vehicleId: string }) {
  const { t } = useTranslation();
  const company = useCompany();
  const stored = useStoredVehicles().data;
  const value = stored?.prices[vehicleId];
  // The price is in the currency it was set in, not in the main one of the day.
  const currency = stored?.currencies?.[vehicleId] ?? company.main_currency ?? "";
  return (
    <span className="price-shown">
      {value ? `${value} ${currency}` : <span className="muted">{t("prices.not_set")}</span>}
    </span>
  );
}

/** The top of the page of what lies in the stock — of an item and of a vehicle alike
 * (customer's decision of 08.12.2026): the way back and the card in one line, at its two ends;
 * under it one block — the name and what the thing is. What lies where goes under the block as
 * plain lists, warehouse by warehouse, not blocks. */
function UnitHead({ name, facts, card }: { name: string; facts: string[][]; card: ReactNode }) {
  const { t } = useTranslation();
  const company = useCompany();
  return (
    <>
      <div className="unit-nav">
        <Link to={companyPath(company, "/warehouse?tab=stock")}>← {t("warehouse.tab_stock")}</Link>
        {card}
      </div>
      <section className="card unit-card">
        <h1>{name}</h1>
        {facts.length ? (
          <dl className="goods-facts">
            {facts.map(([label, value]) => (
              <div key={label}>
                <dt>{label}</dt>
                <dd>{value}</dd>
              </div>
            ))}
          </dl>
        ) : null}
      </section>
    </>
  );
}

/** The card of an item in the stock (customer's decision of 21.11.2026): a double press on its
 * row opens it. What lies where, the sale prices, and the units or the lots warehouse by
 * warehouse — each list in a window of its own that is scrolled, so a thousand units do not
 * stretch the page. The catalog, where the item itself is edited, is a link. Opened from a
 * warehouse of the view by warehouses, it shows that warehouse only. */
export function StockItemPage() {
  const { t, i18n } = useTranslation();
  const categoryLabel = useCategoryLabel();
  const company = useCompany();
  const can = useCan();
  const quantity = useQuantity();
  const { id = "" } = useParams();
  const place = new URLSearchParams(useLocation().search).get("place") ?? "";
  const full = useApi<{ item: WarehouseItem }>(
    ["warehouse-item", company.public_id, id],
    `/c/${company.public_id}/warehouse/items/${id}`,
    can("warehouse.view"),
  );
  const data = useApi<{ stock: ItemStock }>(
    ["warehouse-item-stock", company.public_id, id],
    `/c/${company.public_id}/warehouse/items/${id}/stock`,
    can("warehouse.view"),
  );
  if (!can("warehouse.view")) return <p className="muted">{t("warehouse.no_access")}</p>;
  const item = full.data?.item;
  if (!item || !data.data) {
    return (
      <div className="page full">
        <Loading />
      </div>
    );
  }
  const places = data.data.stock.places.filter((p) => !place || p.context_id === place);
  // What the goods are, to read and not to edit; only what is filled.
  // Everything about the goods, to read and not to edit (customer's remark of 22.11.2026); only
  // what is filled. A pair with both values pressed is shown as both.
  const pair = (value: string, first: string, second: string) =>
    (value === "both" ? [first, second] : value ? [value] : []).map((v) => t(`warehouse.value_${v}`)).join(", ");
  const facts = [
    [t("warehouse.manufacturer"), item.manufacturer_name],
    [t("warehouse.model_characteristic"), item.model_characteristic],
    [
      t("warehouse.country"),
      item.country
        ? (new Intl.DisplayNames([i18n.language], { type: "region" }).of(item.country) ?? item.country)
        : item.country_other,
    ],
    [t("warehouse.article"), item.article],
    [t("stock.category"), categoryLabel(item.part_category, item.part_subcategory)],
    [t("warehouse.barcodes"), item.barcodes.map((b) => b.code).join(", ")],
    [
      t("warehouse.applicability"),
      item.applicability.map((a) => [a.make_name, a.model_name].filter(Boolean).join(" ")).join(", "),
    ],
    [t("warehouse.attr_side"), pair(item.side, "left", "right")],
    [t("warehouse.attr_longitudinal"), pair(item.longitudinal, "front", "rear")],
    [t("warehouse.attr_vertical"), pair(item.vertical, "upper", "lower")],
    [t("warehouse.attr_placement"), pair(item.placement, "inner", "outer")],
    [t("warehouse.attr_originality"), item.originality ? t(`warehouse.value_${item.originality}`) : ""],
    [t("warehouse.attr_condition"), item.condition ? t(`warehouse.value_${item.condition}`) : ""],
    [t("warehouse.comment"), item.comment],
  ].filter(([, value]) => value);
  return (
    <div className="page full">
      <UnitHead
        name={item.name}
        facts={facts}
        card={
          can("warehouse.catalog.manage") ? (
            <Link className="button secondary" to={companyPath(company, `/warehouse/items/${item.id}`)} state={{ from: "stock" }}>
              {t("stock.to_card")}
            </Link>
          ) : null
        }
      />
      {/* A material is priced by the item or by its lots; the units of a piece item carry their
          price in their own lines (customer's remark of 21.11.2026). */}
      {item.accounting === "batch" ? <PricesCard item={item} /> : null}
      {places.length === 0 ? (
        <Card>
          <p className="muted">{t("stock.item_empty")}</p>
        </Card>
      ) : null}
      {places.map((p) => (
        <section key={p.context_id} className="stock-place" aria-label={p.location_name}>
          <PlaceDetails item={item} place={p} title={`${p.location_name} — ${quantity(p.quantity, item.unit)}`} />
        </section>
      ))}
      <IssuedCard item={item} />
    </div>
  );
}

/** A vehicle that lies on a warehouse, as a unit of the stock (customer's decision of
 * 08.12.2026): the same page as of an item — what it is, to read; the warehouse with its one
 * unit, the purchase price and the sale price, which is set here. While it lies on a warehouse
 * this page is its main one; the card of the vehicle is a link. */
export function StockVehiclePage() {
  const { t, i18n } = useTranslation();
  const company = useCompany();
  const can = useCan();
  const quantity = useQuantity();
  const { id = "" } = useParams();
  const vehicles = useVehicles();
  const storages = useApi<{ storages: Storage[] }>(
    ["warehouse-storages", company.public_id],
    `/c/${company.public_id}/warehouse/storages`,
    can("warehouse.view"),
  );
  const kept = useStoredVehicles();
  const [marked, setMarked] = useState(false);
  if (!can("warehouse.view")) return <p className="muted">{t("warehouse.no_access")}</p>;
  const back = <Link to={companyPath(company, "/warehouse?tab=stock")}>← {t("warehouse.tab_stock")}</Link>;
  if (!vehicles.data || !storages.data) {
    return (
      <div className="page full">
        <Loading />
      </div>
    );
  }
  const v = vehicles.data.vehicles.find((one) => one.id === id);
  const card = companyPath(company, `/vehicles/${id}`);
  // Taken back to the garage, or not a vehicle of the company: it is not in the stock.
  if (!v || !v.storage) {
    return (
      <div className="page full">
        {back}
        <Card>
          <p className="muted">{t("stock.vehicle_not_stored")}</p>
          {v ? <Link to={card}>{t("stock.to_card")}</Link> : null}
        </Card>
      </div>
    );
  }
  const made = v.characteristics.manufacture_country ?? "";
  const warehouse = storages.data.storages.find((p) => p.context_id === v.storage?.context_id)?.location_name ?? "";
  // What is done with the vehicle is done as with a unit of an item: it is marked, and the
  // buttons stand at the right of the name of the warehouse (customer's decision of 08.12.2026).
  const marking =
    can("warehouse.price.set") ||
    can("warehouse.tags.edit") ||
    can("warehouse.sell") ||
    can("warehouse.move") ||
    can("vehicle.dispose") ||
    (can("vehicle.edit") && !v.acquisition);
  const place = kept.data?.places[v.id] ?? "";
  // What the vehicle is, as of an item: the maker first. Its plate is not here — on a warehouse
  // it is a unit of the stock, and the plate is in its card (customer's decision of 08.12.2026).
  const facts = [
    [t("warehouse.manufacturer"), v.characteristics.make_name],
    [t("warehouse.model_characteristic"), v.characteristics.model_name],
    [
      t("warehouse.country"),
      /^[A-Z]{2}$/.test(made) ? (new Intl.DisplayNames([i18n.language], { type: "region" }).of(made) ?? made) : made,
    ],
    [t("stock.category"), t("stock.category_vehicle")],
  ].filter(([, value]) => value);
  return (
    <div className="page full">
      <UnitHead
        name={v.name}
        facts={facts}
        card={
          <Link className="button secondary" to={card}>
            {t("stock.to_card")}
          </Link>
        }
      />
      {/* The warehouse with its one unit, as the units of an item are listed. */}
      <section className="stock-place" aria-label={warehouse}>
        <div className="place-head">
          <h2>
            {warehouse} — {quantity(1, "piece")}
          </h2>
          {marked && marking ? (
            <VehicleBar vehicle={v} contextId={v.storage.context_id} place={place} onDone={() => setMarked(false)} />
          ) : null}
        </div>
        <div className="scroll-window">
          <table className="units-table">
            <thead>
              <tr>
                {marking ? <th className="mark-col" /> : null}
                <th className="num-col">№</th>
                <th className="id-col">{t("stock.asset_id")}</th>
                <th>{t("stock.tags")}</th>
                <th className="cost-col">{t("receipts.unit_cost")}</th>
                <th className="price-col">{t("stock.sale_price")}</th>
              </tr>
            </thead>
            <tbody>
              <tr
                data-testid="stock-vehicle-unit"
                className={marking ? "markable" : undefined}
                onClick={marking ? (e) => !isControl(e.target) && setMarked(!marked) : undefined}
              >
                {marking ? (
                  <td className="mark-col">
                    <input type="checkbox" aria-label={v.vehicle_id} checked={marked} onChange={(e) => setMarked(e.target.checked)} />
                  </td>
                ) : null}
                <td>1</td>
                <td>{v.vehicle_id}</td>
                <td data-testid="stock-vehicle-place">{place || <span className="muted">—</span>}</td>
                <td className="cost-col">
                  {v.acquisition ? (
                    `${Number(v.acquisition.cost)} ${v.acquisition.currency}`
                  ) : (
                    <span className="muted">{t("prices.not_set")}</span>
                  )}
                </td>
                <td className="price-col">
                  <StoredPrice vehicleId={v.id} />
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}

/** What is done with a vehicle that lies on a warehouse, marked in its line (customer's decision
 * of 08.12.2026): its sale price, its purchase price while it has none, its storage place, into
 * an order — which sells it — to another warehouse, written off. It does not go to a service
 * from here: that is done from its card. */
/** A click anywhere in a row marks it, not only on the tick (customer's remark of 09.12.2026);
 * a click on a field, a button or a link of the row does its own work. */
function isControl(target: EventTarget): boolean {
  return target instanceof Element && target.closest("input, button, a, select, textarea, label") !== null;
}

function VehicleBar({
  vehicle,
  contextId,
  place,
  onDone,
}: {
  vehicle: Vehicle;
  contextId: string;
  place: string;
  onDone: () => void;
}) {
  const { t } = useTranslation();
  const company = useCompany();
  const can = useCan();
  const client = useQueryClient();
  const base = `/c/${company.public_id}/warehouse/vehicles/${vehicle.id}`;
  const price = useCommand<Record<string, unknown>, unknown>(`${base}/price`, "PUT");
  const cost = useCommand<Record<string, unknown>, unknown>(`/c/${company.public_id}/vehicles/${vehicle.id}/acquisition`, "PUT");
  const placing = useCommand<Record<string, unknown>, unknown>(`${base}/place`);
  const moving = useCommand<Record<string, unknown>, unknown>(`${base}/move`);
  const [what, setWhat] = useState<"price" | "cost" | "place" | "move" | null>(null);
  const [opened, setOpened] = useState<"order" | "write_off" | null>(null);
  const [amount, setAmount] = useState("");
  const [tags, setTags] = useState<string[]>(place ? [place] : []);
  const [target, setTarget] = useState("");
  const others = useWarehouses().filter((w) => w.context_id !== contextId);
  // A new price or cost is offered in the main currency and another may be chosen; a price
  // that is set keeps its currency (customer's decisions of 30.12.2026).
  const stored = useStoredVehicles().data;
  const kept = stored?.prices[vehicle.id] ? (stored.currencies?.[vehicle.id] ?? null) : null;
  const [currency, setCurrency] = useState(company.main_currency ?? "");
  const pending = price.pending || cost.pending || placing.pending || moving.pending;
  const done = async (result: unknown) => {
    if (result === null) return;
    await client.invalidateQueries({ queryKey: ["warehouse-vehicle-prices", company.public_id] });
    await client.invalidateQueries({ queryKey: ["vehicles", company.public_id] });
    await client.invalidateQueries({ queryKey: ["vehicle", company.public_id, vehicle.id] });
    onDone();
  };
  const save = () => {
    const value = amount.trim() === "" ? null : amount;
    if (what === "price") return price.run({ amount: value, ...(kept || !currency ? {} : { currency }) });
    if (what === "cost") return cost.run({ cost: value, currency: value ? currency : null, expected_version: vehicle.version });
    if (what === "place") return placing.run({ tags });
    return moving.run({ context_id: target, expected_version: vehicle.version });
  };
  const label = what === "cost" ? t("receipts.unit_cost") : t("stock.sale_price");
  const title =
    what === "place" ? t("stock.tags") : what === "move" ? t("operations.new_move") : label;
  const close = () => {
    setWhat(null);
    setAmount("");
  };
  return (
    <div className="units-bar" role="group" aria-label={t("stock.marked", { count: 1 })}>
      {can("warehouse.price.set") ? (
        <button type="button" className="secondary" onClick={() => setWhat("price")}>
          {t("stock.sale_price")}
        </button>
      ) : null}
      {can("vehicle.edit") && !vehicle.acquisition && currency ? (
        <button type="button" className="secondary" onClick={() => setWhat("cost")}>
          {t("receipts.unit_cost")}
        </button>
      ) : null}
      {can("warehouse.tags.edit") ? (
        <button type="button" className="secondary" onClick={() => setWhat("place")}>
          {t("stock.tags")}
        </button>
      ) : null}
      {can("warehouse.sell") ? (
        <button type="button" className="secondary" onClick={() => setOpened("order")}>
          {t("send.to_order")}
        </button>
      ) : null}
      {can("warehouse.move") && others.length ? (
        <button type="button" className="secondary" onClick={() => setWhat("move")}>
          {t("operations.new_move")}
        </button>
      ) : null}
      {can("vehicle.dispose") ? (
        <button type="button" className="secondary" onClick={() => setOpened("write_off")}>
          {t("operations.new_write_off")}
        </button>
      ) : null}
      {what !== null ? (
        // Every action of the bar opens a window above the page, as the write-off does
        // (customer's remark of 09.12.2026).
        <Modal title={`${title}: ${vehicle.name}`} onClose={close} centered>
          {what === "price" || what === "cost" ? (
            <Field label={label}>
              <span className="price-input">
                <input inputMode="decimal" autoFocus value={amount} onChange={(e) => setAmount(e.target.value)} />
                {what === "price" && kept ? (
                  <span className="small muted">{kept}</span>
                ) : (
                  <select className="price-currency" aria-label={t("prices.currency")} value={currency} onChange={(e) => setCurrency(e.target.value)}>
                    {currencies().map((code) => (
                      <option key={code} value={code}>
                        {code}
                      </option>
                    ))}
                  </select>
                )}
              </span>
            </Field>
          ) : null}
          {what === "place" ? (
            <Field label={t("stock.tags")}>
              <PlaceSelect contextId={contextId} value={tags} onChange={setTags} />
            </Field>
          ) : null}
          {what === "move" ? (
            <Field label={t("operations.to")}>
              <select value={target} onChange={(e) => setTarget(e.target.value)}>
                <option value="">—</option>
                {others.map((w) => (
                  <option key={w.context_id} value={w.context_id}>
                    {w.location_name}
                  </option>
                ))}
              </select>
            </Field>
          ) : null}
          <ErrorMessage error={price.error ?? cost.error ?? placing.error ?? moving.error} />
          <div className="actions">
            <button
              type="button"
              disabled={pending || (what === "move" && !target) || (what === "cost" && amount.trim() === "")}
              onClick={async () => done(await save())}
            >
              {what === "move" ? t("operations.new_move") : t("common.save")}
            </button>
          </div>
        </Modal>
      ) : null}
      {opened === "order" ? (
        <ToOrderModal marked={{ vehicle: { id: vehicle.id, name: vehicle.name }, contextId }} onClose={() => setOpened(null)} />
      ) : null}
      {opened === "write_off" ? <VehicleWriteOff vehicle={vehicle} onClose={() => setOpened(null)} /> : null}
    </div>
  );
}

/** A vehicle is written off from the warehouse with a reason, as goods are (customer's decision
 * of 08.12.2026): the reasons are the list of the company; «Other» needs a comment. The command
 * is of the garage (§ 8.4.2): the ownership of the company ends, the card goes to the archive
 * with its history. */
function VehicleWriteOff({ vehicle, onClose }: { vehicle: Vehicle; onClose: () => void }) {
  const { t } = useTranslation();
  const company = useCompany();
  const client = useQueryClient();
  const navigate = useNavigate();
  const reasons = useReasons();
  const reasonName = useReasonName();
  const [reasonId, setReasonId] = useState("");
  const [comment, setComment] = useState("");
  const dispose = useCommand<Record<string, unknown>, unknown>(`/c/${company.public_id}/vehicles/${vehicle.id}/dispose`);
  const reason = (reasons.data?.reasons ?? []).find((r) => r.id === reasonId);
  const ready = reason !== undefined && (reason.code !== "other" || comment.trim() !== "");
  return (
    <Modal title={`${t("operations.new_write_off")}: ${vehicle.name}`} onClose={onClose} centered>
      <p className="small muted">{t("vehicles.dispose_hint")}</p>
      <Field label={t("operations.reason")}>
        <select value={reasonId} onChange={(e) => setReasonId(e.target.value)}>
          <option value="">—</option>
          {(reasons.data?.reasons ?? []).filter((r) => r.state === "active").map((r) => (
            <option key={r.id} value={r.id}>
              {reasonName(r)}
            </option>
          ))}
        </select>
      </Field>
      <Field label={t("warehouse.comment")} hint={t("operations.comment_other")}>
        <input value={comment} onChange={(e) => setComment(e.target.value)} />
      </Field>
      <ErrorMessage error={dispose.error} />
      <div className="actions">
        <button
          type="button"
          disabled={!ready || dispose.pending}
          onClick={async () => {
            if (!reason) return;
            const text = [reasonName(reason), comment.trim()].filter(Boolean).join(": ");
            const result = await dispose.run({ kind: "write_off", reason: text, expected_version: vehicle.version });
            if (result === null) return;
            await client.invalidateQueries({ queryKey: ["vehicles", company.public_id] });
            await client.invalidateQueries({ queryKey: ["vehicle", company.public_id, vehicle.id] });
            navigate(companyPath(company, "/warehouse?tab=stock"));
          }}
        >
          {t("operations.new_write_off")}
        </button>
      </div>
    </Modal>
  );
}

/** The minimum of an item warehouse by warehouse, beside what lies there (§ 11.7.8). The units,
 * the lots and the prices are in the stock list (customer's decision of 21.11.2026). */
export function ItemStockCard({ item }: { item: WarehouseItem }) {
  const { t } = useTranslation();
  const company = useCompany();
  const can = useCan();
  const quantity = useQuantity();
  const data = useApi<{ stock: ItemStock }>(
    ["warehouse-item-stock", company.public_id, item.id],
    `/c/${company.public_id}/warehouse/items/${item.id}/stock`,
    can("warehouse.view"),
  );
  // Every warehouse has a line: what lies there and the minimum beside it (customer's remark of
  // 21.11.2026); a warehouse without the item is in the list too, for its minimum to be set.
  const prices = useApi<{ prices: ItemPrices }>(
    ["warehouse-prices", company.public_id, item.id],
    `/c/${company.public_id}/warehouse/items/${item.id}/prices`,
    can("warehouse.view"),
  );
  if (!can("warehouse.view")) return null;
  const places = data.data?.stock.places ?? [];
  const minimums = prices.data?.prices.minimums ?? [];
  const lines = [
    ...minimums.map((m) => ({ context_id: m.context_id, name: m.location_name, minimum: m.quantity as string | null, known: true })),
    ...places
      .filter((p) => !minimums.some((m) => m.context_id === p.context_id))
      .map((p) => ({ context_id: p.context_id, name: p.location_name, minimum: null as string | null, known: false })),
  ];
  return (
    <Card>
      {data.isLoading ? <Loading /> : null}
      {data.data && lines.length === 0 ? <p className="muted">{t("stock.item_empty")}</p> : null}
      {lines.length ? (
        <div className="place-line head muted small">
          <span>{t("warehouse.storage_warehouse")}</span>
          <span>{t("stock.rest")}</span>
          <span>
            {t("prices.minimum_title")} <Info text={t("prices.minimum_hint")} />
          </span>
        </div>
      ) : null}
      {lines.map((line) => {
        const place = places.find((p) => p.context_id === line.context_id);
        return (
          <div key={line.context_id} className="place-block">
            <div className="place-line">
              <strong>{line.name}</strong>
              <span>{quantity(place?.quantity ?? 0, item.unit)}</span>
              <span>
                {line.known ? (
                  <MinimumField item={item} contextId={line.context_id} value={line.minimum} />
                ) : (
                  "—"
                )}
              </span>
            </div>
          </div>
        );
      })}
    </Card>
  );
}

/** The minimum of an item on a warehouse (§ 11.7.8): empty — no minimum. */
function MinimumField({ item, contextId, value }: { item: WarehouseItem; contextId: string; value: string | null }) {
  const { t } = useTranslation();
  const company = useCompany();
  const can = useCan();
  const client = useQueryClient();
  const save = useCommand<Record<string, unknown>, unknown>(`/c/${company.public_id}/warehouse/items/${item.id}/minimum`, "PUT");
  const saved = value ? String(Number(value)) : "";
  const [draft, setDraft] = useState<string | null>(null);
  return (
    <span className="price-input">
      <input
        inputMode="decimal"
        aria-label={t("prices.minimum_title")}
        value={draft ?? saved}
        disabled={!can("warehouse.catalog.manage")}
        placeholder="—"
        onChange={(e) => setDraft(e.target.value)}
      />
      <span className="small muted">{t(`warehouse.unit_short_${item.unit}`)}</span>
      {draft !== null && draft !== saved ? (
        <button
          type="button"
          onClick={async () => {
            if ((await save.run({ context_id: contextId, quantity: draft.trim() === "" ? null : draft })) === null) return;
            await client.invalidateQueries({ queryKey: ["warehouse-prices", company.public_id, item.id] });
            await client.invalidateQueries({ queryKey: ["warehouse-stock", company.public_id] });
            setDraft(null);
          }}
        >
          {t("common.save")}
        </button>
      ) : null}
      <ErrorMessage error={save.error} />
    </span>
  );
}

/** The units and the lots of an item on one warehouse. */
function PlaceDetails({ item, place, title }: { item: WarehouseItem; place: ItemStock["places"][number]; title: string }) {
  const { t } = useTranslation();
  const company = useCompany();
  const can = useCan();
  const quantity = useQuantity();
  const money = useMoney();
  // The column of the serial numbers is there only when some unit has one.
  const serials = place.assets.some((asset) => asset.serial_number);
  // Several units are marked and changed at once (customer's decision of 21.11.2026).
  const [marked, setMarked] = useState<Set<string>>(new Set());
  const marking =
    can("warehouse.price.set") ||
    can("warehouse.tags.edit") ||
    can("warehouse.sell") ||
    NEW_KINDS.some((kind) => can(RIGHT[kind]));
  const here = place.assets.filter((asset) => marked.has(asset.id)).map((asset) => asset.id);
  const mark = (id: string, on: boolean) => {
    const next = new Set(marked);
    if (on) next.add(id);
    else next.delete(id);
    setMarked(next);
  };
  return (
    <>
      {/* What is done with the marked units stands at the right of the name of the warehouse,
          in its line, not under it (customer's remark of 08.12.2026): each warehouse has its
          own marks, and nothing moves down when a unit is marked. */}
      <div className="place-head">
        <h2>{title}</h2>
        {here.length ? <UnitsBar item={item} contextId={place.context_id} ids={here} onDone={() => setMarked(new Set())} /> : null}
      </div>
      <div className="scroll-window">
          {place.assets.length ? (
            // The columns have their own widths, so nothing moves when a place is being chosen
            // (customer's remark of 22.11.2026).
            <table className={`units-table${serials ? " with-serials" : ""}`}>
              <thead>
                <tr>
                  {marking ? (
                    <th className="mark-col">
                      <input
                        type="checkbox"
                        aria-label={t("stock.mark_all")}
                        title={t("stock.mark_all")}
                        checked={here.length === place.assets.length}
                        onChange={(e) => setMarked(new Set(e.target.checked ? place.assets.map((a) => a.id) : []))}
                      />
                    </th>
                  ) : null}
                  <th className="num-col">№</th>
                  <th className="id-col">{t("stock.asset_id")}</th>
                  {serials ? <th className="serial-col">{t("receipts.serial_number")}</th> : null}
                  <th>{t("stock.tags")}</th>
                  <th className="cost-col">{t("receipts.unit_cost")}</th>
                  <th className="price-col">{t("stock.sale_price")}</th>
                </tr>
              </thead>
              <tbody>
                {place.assets.map((asset, index) => (
                  <tr
                    key={asset.id}
                    className={marking ? "markable" : undefined}
                    onClick={marking ? (e) => !isControl(e.target) && mark(asset.id, !marked.has(asset.id)) : undefined}
                  >
                    {marking ? (
                      <td className="mark-col">
                        <input
                          type="checkbox"
                          aria-label={asset.public_id}
                          checked={marked.has(asset.id)}
                          onChange={(e) => mark(asset.id, e.target.checked)}
                        />
                      </td>
                    ) : null}
                    <td>{index + 1}</td>
                    <td>{asset.public_id}</td>
                    {serials ? <td>{asset.serial_number || "—"}</td> : null}
                    <td>
                      <Tags kind="assets" id={asset.id} tags={asset.tags} item={item} contextId={place.context_id} />
                    </td>
                    <td className="cost-col">{money(asset.purchase_cost, asset.currency)}</td>
                    <td className="price-col">
                      <AssetPrice item={item} assetId={asset.id} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : null}
          {place.lots.map((lot) => (
            <div key={lot.id} className="card" style={{ padding: 12, marginTop: 8 }}>
              <p>
                <strong>{lot.public_id}</strong> — {quantity(lot.quantity, item.unit)}
                {lot.external_number ? ` · ${t("receipts.lot_external_number")}: ${lot.external_number}` : ""}
                {lot.expiry_date ? ` · ${t("receipts.lot_expiry_date")}: ${lot.expiry_date}` : ""}{" "}
                {lot.expired ? <span className="badge warn">{t("stock.expired")}</span> : null}
              </p>
              <p className="small">
                {[
                  ...lot.stock.map((s) =>
                    s.packaging_id
                      ? t("stock.packs", { packs: s.packs, size: quantity(s.packaging_quantity ?? 0, item.unit) })
                      : t("stock.loose", { quantity: quantity(s.quantity, item.unit) }),
                  ),
                  ...lot.opened_packages.map((o) =>
                    t("stock.opened", { remaining: quantity(o.remaining, item.unit), size: quantity(o.packaging_quantity, item.unit) }),
                  ),
                ].join("; ")}
                {lot.parent ? ` · ${t("stock.parent", { lot: lot.parent })}` : ""}
              </p>
              {can("warehouse.repack") ? (
                <Link
                  className="button secondary"
                  to={companyPath(company, `/warehouse/repack?item=${item.id}&lot=${lot.id}&context=${place.context_id}`)}
                >
                  {t("operations.repack")}
                </Link>
              ) : null}
              <table>
                <thead>
                  <tr>
                    <th>{t("receipts.number_short")}</th>
                    <th>{t("receipts.received_at")}</th>
                    <th>{t("stock.received")}</th>
                    <th>{t("stock.remaining")}</th>
                    <th>{t("receipts.unit_cost")}</th>
                  </tr>
                </thead>
                <tbody>
                  {lot.layers.map((layer, index) => (
                    <tr key={index}>
                      <td>{layer.receipt_number ?? "—"}</td>
                      <td>{new Date(layer.received_at).toLocaleDateString()}</td>
                      <td>{quantity(layer.received_quantity, item.unit)}</td>
                      <td>{quantity(layer.remaining, item.unit)}</td>
                      <td>{money(layer.unit_cost, lot.currency)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <Tags kind="lots" id={lot.id} tags={lot.tags} item={item} contextId={place.context_id} />
            </div>
          ))}
      </div>
    </>
  );
}

/** What is done with the marked units at once (customer's decision of 21.11.2026): one sale
 * price or one storage place for all of them. The line stays above the list while it is
 * scrolled. */
function UnitsBar({
  item,
  contextId,
  ids,
  onDone,
}: {
  item: WarehouseItem;
  contextId: string;
  ids: string[];
  onDone: () => void;
}) {
  const { t } = useTranslation();
  const company = useCompany();
  const can = useCan();
  const client = useQueryClient();
  const base = `/c/${company.public_id}/warehouse/items/${item.id}/units`;
  const price = useCommand<Record<string, unknown>, unknown>(`${base}/price`);
  const places = useCommand<Record<string, unknown>, unknown>(`${base}/tags`);
  const [what, setWhat] = useState<"price" | "place" | null>(null);
  // Goods leave the warehouse into an order or into a service (customer's decision of
  // 22.11.2026); a service is offered where the location of the warehouse has one.
  const [sending, setSending] = useState<"order" | "service" | null>(null);
  const locationId = useWarehouses().find((w) => w.context_id === contextId)?.location_id ?? "";
  const withService = serviceLocations(useLocations().data?.locations).some((l) => l.id === locationId);
  const marked = { item, contextId, ids };
  const [amount, setAmount] = useState("");
  // The own price of the marked units: a new one is offered in the main currency, and another
  // may be chosen; units that have an own price keep its currency (customer's decision of
  // 30.12.2026).
  const known = useApi<{ prices: ItemPrices }>(
    ["warehouse-prices", company.public_id, item.id],
    `/c/${company.public_id}/warehouse/items/${item.id}/prices`,
  ).data?.prices.assets;
  const kept = known?.find((a) => ids.includes(a.id) && a.sale_price !== null)?.currency ?? null;
  const [chosen, setChosen] = useState(company.main_currency ?? "");
  const [tags, setTags] = useState<string[]>([]);
  const navigate = useNavigate();
  // The marked units go straight into an operation of the warehouse (customer's remark of
  // 22.11.2026): the operation opens with this warehouse, this item and these units chosen.
  const operate = (kind: string) =>
    navigate(companyPath(company, `/warehouse/operations/new?kind=${kind}`), {
      state: { context_id: contextId, item, asset_ids: ids },
    });
  const done = async (result: unknown) => {
    if (result === null) return;
    await client.invalidateQueries({ queryKey: ["warehouse-prices", company.public_id, item.id] });
    await client.invalidateQueries({ queryKey: ["warehouse-item-stock", company.public_id, item.id] });
    await client.invalidateQueries({ queryKey: ["warehouse-stock", company.public_id] });
    onDone();
  };
  return (
    <div className="units-bar" role="group" aria-label={t("stock.marked", { count: ids.length })}>
      <strong>{t("stock.marked", { count: ids.length })}</strong>
      {what === null ? (
        <>
          {can("warehouse.price.set") ? (
            <button type="button" className="secondary" onClick={() => setWhat("price")}>
              {t("stock.sale_price")}
            </button>
          ) : null}
          {can("warehouse.tags.edit") ? (
            <button type="button" className="secondary" onClick={() => setWhat("place")}>
              {t("stock.tags")}
            </button>
          ) : null}
          {can("warehouse.sell") || can("warehouse.issue") ? (
            <button type="button" className="secondary" onClick={() => setSending("order")}>
              {t("send.to_order")}
            </button>
          ) : null}
          {withService && can("service.view") && (can("warehouse.sell") || can("warehouse.issue")) ? (
            <button type="button" className="secondary" onClick={() => setSending("service")}>
              {t("send.to_service")}
            </button>
          ) : null}
          {OFFERED_KINDS.filter((kind) => can(RIGHT[kind])).map((kind) => (
            <button key={kind} type="button" className="secondary" onClick={() => operate(kind)}>
              {t(`operations.new_${kind}`)}
            </button>
          ))}
        </>
      ) : null}
      {what === "price" ? (
        <>
          <span className="price-input">
            <input
              inputMode="decimal"
              autoFocus
              aria-label={t("stock.sale_price")}
              placeholder={t("stock.sale_price")}
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
            />
            {kept ? (
              <span className="small muted">{kept}</span>
            ) : (
              <select className="price-currency" aria-label={t("prices.currency")} value={chosen} onChange={(e) => setChosen(e.target.value)}>
                {currencies().map((code) => (
                  <option key={code} value={code}>
                    {code}
                  </option>
                ))}
              </select>
            )}
          </span>
          <button
            type="button"
            disabled={price.pending}
            onClick={async () =>
              done(await price.run({ asset_ids: ids, amount: amount.trim() === "" ? null : amount, ...(kept || !chosen ? {} : { currency: chosen }) }))
            }
          >
            {t("common.save")}
          </button>
        </>
      ) : null}
      {what === "place" ? (
        <>
          <PlaceSelect contextId={contextId} value={tags} onChange={setTags} />
          <button type="button" disabled={places.pending} onClick={async () => done(await places.run({ asset_ids: ids, tags }))}>
            {t("common.save")}
          </button>
        </>
      ) : null}
      {what !== null ? (
        <button type="button" className="secondary" onClick={() => setWhat(null)}>
          {t("common.cancel")}
        </button>
      ) : null}
      <ErrorMessage error={price.error ?? places.error} />
      {sending === "order" ? <ToOrderModal marked={marked} onClose={() => setSending(null)} /> : null}
      {sending === "service" ? (
        <ToServiceModal marked={marked} locationId={locationId} onClose={() => setSending(null)} />
      ) : null}
    </div>
  );
}

/** Issued with a return possible and still out (§ 11.4.1). */
function IssuedCard({ item }: { item: WarehouseItem }) {
  const { t } = useTranslation();
  const company = useCompany();
  const quantity = useQuantity();
  const issued = useApi<{ issued: { operation_id: string; number: number; vehicle_name: string; asset: string | null; lot: string | null; quantity: string }[] }>(
    ["warehouse-item-issued", company.public_id, item.id],
    `/c/${company.public_id}/warehouse/items/${item.id}/issued`,
  );
  const rows = issued.data?.issued ?? [];
  if (!rows.length) return null;
  return (
    <Card title={t("stock.issued_title")}>
      <ul className="scroll-window">
        {rows.map((row) => (
          <li key={`${row.operation_id}-${row.asset ?? row.lot}`}>
            <Link to={companyPath(company, `/warehouse/operations/${row.operation_id}`)}>№ {row.number}</Link> ·{" "}
            {row.vehicle_name} · {row.asset ?? row.lot} · {quantity(row.quantity, item.unit)}
          </li>
        ))}
      </ul>
    </Card>
  );
}

/** Text marks of a place for one asset or lot — hints where to look (§ 11.1.9). */
function Tags({
  kind,
  id,
  tags,
  item,
  contextId,
}: {
  kind: "assets" | "lots";
  id: string;
  tags: string[];
  item: WarehouseItem;
  contextId: string;
}) {
  const { t } = useTranslation();
  const company = useCompany();
  const can = useCan();
  const client = useQueryClient();
  const [chosen, setChosen] = useState<string[] | null>(null);
  const save = useCommand<{ tags: string[] }, unknown>(`/c/${company.public_id}/warehouse/${kind}/${id}/tags`);
  if (chosen === null) {
    return (
      <span className="small">
        {tags.join(", ") || <span className="muted">{t("places.no_place")}</span>}{" "}
        {can("warehouse.tags.edit") ? (
          <button
            type="button"
            className="icon-button"
            aria-label={t("stock.edit_tags")}
            title={t("stock.edit_tags")}
            onClick={() => setChosen(tags)}
          >
            <Icon name="edit" size={14} />
          </button>
        ) : null}
      </span>
    );
  }
  return (
    <span className="place-edit">
      <PlaceSelect contextId={contextId} value={chosen} onChange={setChosen} />
      {/* Small buttons beside the list (customer's remark of 22.11.2026): the line keeps its
          height and nothing moves aside. */}
      <button
        type="button"
        className="icon-button primary"
        aria-label={t("common.save")}
        title={t("common.save")}
        disabled={save.pending}
        onClick={async () => {
          if ((await save.run({ tags: chosen })) !== null) {
            setChosen(null);
            await client.invalidateQueries({ queryKey: ["warehouse-item-stock", company.public_id, item.id] });
            await client.invalidateQueries({ queryKey: ["warehouse-stock", company.public_id] });
          }
        }}
      >
        <Icon name="check" size={16} />
      </button>
      <button
        type="button"
        className="icon-button"
        aria-label={t("common.cancel")}
        title={t("common.cancel")}
        onClick={() => setChosen(null)}
      >
        <Icon name="close" size={16} />
      </button>
      <ErrorMessage error={save.error} />
    </span>
  );
}

/** Articles of suppliers linked to the item (§ 11.2.17). */
export function SupplierArticles({ item }: { item: WarehouseItem }) {
  const { t } = useTranslation();
  const company = useCompany();
  const can = useCan();
  const client = useQueryClient();
  const base = `/c/${company.public_id}/warehouse/items/${item.id}/supplier-articles`;
  const list = useApi<{ articles: SupplierArticle[] }>(["supplier-articles", company.public_id, item.id], base);
  const suppliers = useApi<{ counterparties: Counterparty[] }>(
    ["counterparties", company.public_id, "", false],
    `/c/${company.public_id}/counterparties?q=&state=active`,
    can("counterparty.view") && can("warehouse.catalog.manage"),
  );
  const add = useCommand<Record<string, string>, unknown>(base);
  const remove = useCommand<{ id: string }, unknown>((body) => `${base}/${body.id}`, "DELETE");
  const [draft, setDraft] = useState({ supplier_id: "", article: "", supplier_name: "" });
  const refresh = () => client.invalidateQueries({ queryKey: ["supplier-articles", company.public_id, item.id] });
  const articles = list.data?.articles ?? [];
  if (!can("warehouse.catalog.manage") && articles.length === 0) return null;
  return (
    <Card title={t("articles.title")}>
      {articles.length === 0 ? <p className="muted">{t("articles.none")}</p> : null}
      <ul>
        {articles.map((a) => (
          <li key={a.id}>
            {a.supplier.name}: <strong>{a.article}</strong>
            {a.supplier_name ? ` — ${a.supplier_name}` : ""}{" "}
            {can("warehouse.catalog.manage") ? (
              <button
                type="button"
                className="link"
                onClick={async () => {
                  if ((await remove.run({ id: a.id })) !== null) await refresh();
                }}
              >
                {t("articles.remove")}
              </button>
            ) : null}
          </li>
        ))}
      </ul>
      {can("warehouse.catalog.manage") ? (
        <div className="row">
          <Field label={t("receipts.supplier")}>
            <select value={draft.supplier_id} onChange={(e) => setDraft({ ...draft, supplier_id: e.target.value })}>
              <option value="">—</option>
              {(suppliers.data?.counterparties ?? []).map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </Field>
          <Field label={t("articles.article")}>
            <input value={draft.article} onChange={(e) => setDraft({ ...draft, article: e.target.value })} />
          </Field>
          <Field label={t("articles.supplier_name")}>
            <input value={draft.supplier_name} onChange={(e) => setDraft({ ...draft, supplier_name: e.target.value })} />
          </Field>
          <button
            type="button"
            style={{ alignSelf: "end" }}
            disabled={add.pending || !draft.supplier_id || !draft.article.trim()}
            onClick={async () => {
              if ((await add.run(draft)) !== null) {
                setDraft({ supplier_id: "", article: "", supplier_name: "" });
                await refresh();
              }
            }}
          >
            {t("articles.add")}
          </button>
        </div>
      ) : null}
      <ErrorMessage error={add.error ?? remove.error} />
    </Card>
  );
}
