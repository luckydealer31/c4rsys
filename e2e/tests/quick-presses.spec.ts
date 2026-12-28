import { expect, test, type Locator } from "@playwright/test";

import { bangkok, bangkokIso, createCompany, ok, registerUser, uniqueEmail, waitForServer } from "../lib/api";
import { t } from "../lib/i18n";

// Customer's request of 28.12.2026: while a slow connection still shows the old, one more press of
// the same button does nothing twice — in the money, the orders, the trips, the warehouse and the
// tyre fitting alike.
const DELAY = 1000;

test("what is pressed twice on a slow connection is done once", async ({ page }) => {
  await waitForServer(page);
  await registerUser(page, uniqueEmail("quick"), "Анна", "Петрова");
  const s = await createCompany(page);
  const c = `/c/${s.cmp}`;
  const count = async (path: string, list: string) => ((await ok(page, "GET", `${c}${path}`))[list] as unknown[]).length;

  let slow = false;
  const refused: string[] = [];
  await page.route("**/api/**", async (route) => {
    if (slow && route.request().method() === "GET") await new Promise((resolve) => setTimeout(resolve, DELAY));
    await route.continue().catch(() => undefined);
  });
  page.on("response", (response) => {
    if (response.request().method() !== "GET" && !response.ok()) refused.push(`${response.status()} ${response.url()}`);
  });
  /** Pressed, and pressed again after the answer if it still can be. */
  const twice = async (button: Locator, path: string) => {
    const answered = page.waitForResponse((r) => r.request().method() !== "GET" && r.url().endsWith(path));
    slow = true;
    await button.click();
    expect((await answered).ok()).toBe(true);
    await page.waitForTimeout(200);
    if ((await button.count()) && (await button.isEnabled())) await button.click({ timeout: 700 }).catch(() => undefined);
    await page.waitForTimeout(500);
    slow = false;
  };
  const window = page.getByRole("dialog");
  const named = (root: Locator, name: string) => root.getByRole("button", { name, exact: true });

  // The deposit of a booking is paid.
  await ok(page, "PUT", `${c}/tariffs/${s.tariff}/vehicles/${s.vehicle}`, {
    rates: [{ from: 1, rate: "1000" }],
    mileage: { mode: "unlimited" },
    deposit: { required: true, amount: "5000" },
  });
  const rental = (
    await ok(page, "POST", `${c}/bookings`, {
      vehicle_card_id: s.vehicle,
      tariff_id: s.tariff,
      client_id: s.client,
      issue_location_id: s.location,
      planned_start: bangkokIso(1, "10:00"),
      planned_end: bangkokIso(2, "10:00"),
    })
  ).rental as { id: string };
  await ok(page, "POST", `${c}/cash-accounts`, { name: "Касса", type: "cash", currency: "THB" });
  await page.goto(`${s.base}/rentals/${rental.id}`);
  await named(page.locator("main"), t("deposit.pay")).first().click();
  await twice(named(window, t("deposit.pay")), "/payments/cash");
  await expect(window).toHaveCount(0);
  expect(await count("/payments", "payments")).toBe(1);

  // A new order.
  let orders = await count("/orders", "orders");
  await page.goto(`${s.base}/orders`);
  await page.getByTestId("new-order").click();
  const form = page.getByTestId("new-order-form");
  await form.getByRole("combobox", { name: t("rentals.find_client") }).fill("Иван");
  await form.getByRole("button", { name: /Иван Петров ·/ }).click();
  await twice(named(form, t("orders.save_preliminary")), "/orders");
  await expect(page).toHaveURL(/\/orders\/[0-9a-f-]+$/);
  expect(await count("/orders", "orders")).toBe(orders + 1);

  // A trip that has happened is written down.
  const chalong = ((await ok(page, "POST", `${c}/locations`, { name: "Чалонг" })).location as { id: string }).id;
  await page.goto(`${s.base}/vehicles/${s.vehicle}?tab=moves`);
  await page.getByRole("button", { name: t("trips.new"), exact: true }).click();
  const moments = window.locator(".date-field.with-time");
  const planned = (await moments.nth(0).getAttribute("data-value")) ?? "";
  for (const [i, hours] of [3, 2].entries()) {
    const value = new Date(Date.parse(`${planned}:00Z`) - hours * 3600_000).toISOString().slice(0, 16);
    await moments.nth(i).locator("input").first().fill(value);
  }
  const driver = window.locator("label.field").filter({ has: page.getByText(t("trips.driver"), { exact: true }) }).locator("select");
  await driver.selectOption({ index: 1 });
  await window.locator(".trip-point").nth(1).locator("select").selectOption(chalong);
  await twice(named(window, t("trips.record")), "/deliveries/record");
  await expect(window).toHaveCount(0);
  expect(await count("/deliveries", "deliveries")).toBe(1);

  // Goods leave the stock into a new order: two requests by one press.
  await ok(page, "POST", `${c}/modules/warehouse/connect`, { locations: [s.location] });
  const locations = (await ok(page, "GET", `${c}/locations`)).locations as { contexts: { id: string; type: string }[] }[];
  const context = locations.flatMap((l) => l.contexts).find((one) => one.type === "warehouse")!.id;
  const item = ((await ok(page, "POST", `${c}/warehouse/items`, { name: "Колодки", unit: "piece" })).item as { id: string }).id;
  const receipt = (
    await ok(page, "POST", `${c}/warehouse/receipts`, {
      source: "purchase",
      context_id: context,
      lines: [{ item_id: item, quantity: 1, unit_cost: "100" }],
    })
  ).receipt as { id: string; version: number };
  await ok(page, "POST", `${c}/warehouse/receipts/${receipt.id}/post`, { expected_version: receipt.version });
  orders = await count("/orders", "orders");
  await page.goto(`${s.base}/warehouse/stock/${item}`);
  await page.getByRole("checkbox", { name: t("stock.mark_all"), exact: true }).check();
  await named(page.locator(".units-bar"), t("send.to_order")).click();
  await named(window, t("send.new_order")).click();
  await named(window, t("send.own_vehicle")).click();
  await window.getByRole("combobox", { name: t("operations.vehicle") }).selectOption({ index: 1 });
  await twice(named(window, t("sales.add_button")), "/sale-lines");
  await expect(page).toHaveURL(/\/orders\/[0-9a-f-]+$/);
  expect(await count("/orders", "orders")).toBe(orders + 1);

  // The tyre fitting: a post, and a vehicle is given a time.
  await ok(page, "POST", `${c}/modules/tyres/connect`, { locations: [s.location] });
  await page.goto(`${s.base}/tyres?tab=settings`);
  await named(page.locator("main"), `${t("tyres.add_post")}: Пхукет`).click();
  await window.getByLabel(t("tyres.name")).fill("Пост 1");
  await twice(named(window, t("common.add")), "/tyres/posts");
  await expect(window).toHaveCount(0);
  await ok(page, "POST", `${c}/tyres/visits`, {
    location_id: s.location,
    vehicle: { make_other: "Honda", model_other: "City", plate: "AA 77" },
    client: { kind: "person", first_name: "Олег", last_name: "Сидоров", contacts: [{ kind: "phone", value: "+66812340077" }] },
    planned_start: bangkokIso(1, "10:00"),
    planned_end: bangkokIso(1, "10:30"),
  });
  const visits = await count("/tyres/visits", "visits");
  await page.goto(`${s.base}/tyres?tab=today`);
  await page.getByRole("button", { name: t("tyres.book"), exact: true }).click();
  await window.getByLabel(t("service.intake_find")).fill("AA 77");
  await window.locator(".intake-found button").click();
  await window.getByLabel(t("tyres.starts")).fill(bangkok(3, "11:00"));
  await twice(named(window, t("tyres.book")), "/tyres/visits");
  await expect(window).toHaveCount(0);
  expect(await count("/tyres/visits", "visits")).toBe(visits + 1);

  expect(refused).toEqual([]);
});
