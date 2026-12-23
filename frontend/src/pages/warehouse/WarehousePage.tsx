import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useSearchParams } from "react-router";

import { useApi } from "../../api/queries";
import type { WarehouseItem } from "../../api/types";
import { Icon } from "../../components/icons";
import { RowSearch } from "../../components/RowSearch";
import { Card, Loading, Switch } from "../../components/ui";
import { companyPath, useCan, useCompany } from "../../layout/CompanyShell";
import { SectionTabs } from "../../layout/SectionTabs";
import { InSubBar, SubBar } from "../../layout/SubBar";
import { useFirstTab } from "../../layout/tabOrder";
import { SectionSearch } from "../search/SearchPage";
import { useCategoryLabel } from "./Categories";
import { InventoriesList } from "./Inventory";
import { OFFERED_KINDS, OperationsList, RIGHT, WarehouseSettingsCard } from "./Operations";
import { PurchasesList } from "./Purchases";
import { ReceiptsList } from "./Receipts";
import { ReservesList } from "./Reserves";
import { StockList } from "./Stock";

const TABS = ["stock", "items", "receipts", "operations", "reserves", "inventory", "purchases", "storages"] as const;
type Tab = (typeof TABS)[number];

/** Section «Warehouse» (ТЗ гл. 11): stock, the catalog, receipts, purchases and the warehouses
 * of locations. PROPOSAL: the stock is the first tab. The section is laid out as the others are
 * (customer's remarks of 20.11.2026): no heading — the menu says where one is; the tabs at the
 * left; the buttons of the open tab in a column at the right. */
export function WarehousePage() {
  const { t } = useTranslation();
  const company = useCompany();
  const can = useCan();
  const [params, setParams] = useSearchParams();
  const wanted = params.get("tab") as Tab | null;
  const firstTab = useFirstTab("warehouse");
  const tab: Tab = wanted && TABS.includes(wanted) ? wanted : (firstTab(TABS) ?? "stock");
  const receive: [boolean, string, string] = [can("warehouse.receive"), "/warehouse/receipts/new", t("receipts.create")];
  const actions: [boolean, string, string][] =
    tab === "stock"
      ? [receive, [can("warehouse.receive") && can("warehouse.sell"), "/warehouse/sale", t("sales.sell")]]
      : tab === "items"
        ? [
            [can("warehouse.catalog.manage"), "/warehouse/items/new", t("warehouse.create_item")],
            [can("warehouse.catalog.manage") && can("import.run"), "/warehouse/import", t("warehouse.import")],
          ]
        : tab === "receipts"
          ? [receive]
          : tab === "operations"
            ? OFFERED_KINDS.map((kind): [boolean, string, string] => [
                can(RIGHT[kind]),
                `/warehouse/operations/new?kind=${kind}`,
                t(`operations.new_${kind}`),
              ])
            : tab === "purchases"
              ? [[can("warehouse.purchase"), "/warehouse/purchases/new", t("purchases.create")]]
              : [];
  const allowed = can("warehouse.view") || tab === "purchases" ? actions.filter(([may]) => may) : [];
  // One search for the section: what is typed stays when another tab is opened.
  const [q, setQ] = useState("");
  return (
    <div className="page full">
      <h1 className="sr-only">{t("nav.warehouse")}</h1>
      {/* Nothing but the search of the section stands in the line of the tabs, on every tab; the
          buttons of the open tab stand below it (customer's decisions of 13.12.2026). */}
      <div className="under-tabs">
          <SectionTabs
            section="warehouse"
            current={tab}
            tabs={TABS.map((key) => ({ key, text: t(`warehouse.tab_${key}`) }))}
            onSelect={(key) => setParams({ tab: key })}
            end={
              <div className="section-end">
                <SectionSearch compact value={q} onSearch={setQ} />
              </div>
            }
          />
          <SubBar
            end={allowed.length ? (
            <div className="section-actions" role="group" aria-label={t("vehicles.actions_title")}>
              {allowed.map(([, path, label]) => (
                <Link key={path} className="button secondary" to={companyPath(company, path)}>
                  <Icon name="plus" size={16} /> {label}
                </Link>
              ))}
            </div>
          ) : null}
          >
          {tab === "stock" ? <StockList q={q} /> : null}
          {tab === "items" ? <Items q={q} /> : null}
          {tab !== "stock" && tab !== "items" ? (
            <RowSearch q={q}>
              {tab === "receipts" ? <ReceiptsList /> : null}
              {tab === "operations" ? <OperationsList /> : null}
              {tab === "reserves" ? <ReservesList /> : null}
              {tab === "inventory" ? <InventoriesList /> : null}
              {tab === "purchases" ? <PurchasesList /> : null}
              {tab === "storages" ? <Storages /> : null}
            </RowSearch>
          ) : null}
          </SubBar>
      </div>
    </div>
  );
}

function Items({ q: query }: { q: string }) {
  const { t } = useTranslation();
  const categoryLabel = useCategoryLabel();
  const company = useCompany();
  const can = useCan();
  const [archived, setArchived] = useState(false);
  const items = useApi<{ items: WarehouseItem[] }>(
    ["warehouse-items", company.public_id, query, archived],
    `/c/${company.public_id}/warehouse/items?q=${encodeURIComponent(query)}&state=${archived ? "archived" : "active"}`,
    can("warehouse.view"),
  );
  if (!can("warehouse.view")) return <p className="muted">{t("warehouse.no_access")}</p>;
  return (
    <>
      {/* The archive is switched in the line under the tabs, not in the table (customer's remark
          of 23.12.2026). */}
      <InSubBar>
        <div className="list-bar">
          <Switch name={t("warehouse.show_archived")} checked={archived} onChange={setArchived}>
            {t("warehouse.show_archived")}
          </Switch>
        </div>
      </InSubBar>
      <Card>
        {items.isLoading ? <Loading /> : null}
        {items.data?.items.length === 0 ? <p className="muted">{t("warehouse.no_items")}</p> : null}
        {items.data?.items.length ? (
          <table>
            <thead>
              <tr>
                <th>{t("warehouse.name")}</th>
                <th>{t("warehouse.article")}</th>
                <th>{t("categories.category")}</th>
                <th>{t("warehouse.unit")}</th>
                <th>{t("warehouse.manufacturer")}</th>
                <th>{t("warehouse.packagings")}</th>
              </tr>
            </thead>
            <tbody>
              {items.data.items.map((item) => (
                <tr key={item.id}>
                  <td>
                    <Link to={companyPath(company, `/warehouse/items/${item.id}`)}>{item.name}</Link>
                    {item.possible_duplicate ? (
                      <span className="badge warn" style={{ marginLeft: 6 }}>
                        {t("warehouse.possible_duplicate")}
                      </span>
                    ) : null}
                  </td>
                  <td>{item.article || "—"}</td>
                  <td>
                    {categoryLabel(item.part_category, item.part_subcategory) || "—"}
                    {item.category ? <div className="small muted">{item.category}</div> : null}
                  </td>
                  <td>{t(`warehouse.unit_short_${item.unit}`)}</td>
                  <td>{item.manufacturer_name || "—"}</td>
                  <td>
                    {item.packagings
                      .filter((p) => p.state === "active")
                      .map((p) => `${Number(p.quantity)} ${t(`warehouse.unit_short_${item.unit}`)}`)
                      .join(", ") || "—"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : null}
      </Card>
    </>
  );
}

/** Warehouses of locations, each with its own stock (§ 11.1.1); a location has one at most. */
/** The settings of the warehouse (customer's decision of 20.11.2026): what to do with expired
 * goods, how parts are reserved for works, the reasons of a write-off. Warehouses themselves are
 * made in the settings of a location; what lies on them — vehicles too — is in the stock. */
function Storages() {
  return <WarehouseSettingsCard />;
}
