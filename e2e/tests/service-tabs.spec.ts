import { expect, test } from "@playwright/test";

import { violations } from "../lib/a11y";
import { createCompany, ok, registerUser, uniqueEmail, waitForServer } from "../lib/api";
import { t } from "../lib/i18n";
import { sideScroll } from "../lib/mobile";

// Customer's decisions of 25.12.2026: the catalogs of the service are lists under tabs of their
// own, the posts and the act are in the settings of the section, and a new operation is begun in
// a window or on a page, as the profile says.
test("the catalogs, the settings and a new operation of the service", async ({ page }) => {
  await waitForServer(page);
  await registerUser(page, uniqueEmail("service-tabs"), "Анна", "Петрова");
  const s = await createCompany(page);
  const c = `/c/${s.cmp}`;
  const second = ((await ok(page, "POST", `${c}/locations`, { name: "Патонг" })).location as { id: string }).id;
  await ok(page, "POST", `${c}/modules/service/connect`, { locations: [s.location, second] });
  await ok(page, "POST", `${c}/service/works`, { name: "Замена масла", pricing: "fixed", price: "500" });

  const tabs = page.locator(".tabs-bar").first();
  const bar = page.getByTestId("sub-bar");
  const window = page.getByRole("dialog");
  const press = (name: string) => window.getByRole("button", { name, exact: true }).click();

  // The catalogs: the works, the sets, the rates.
  await page.goto(`${s.base}/service`);
  await tabs.getByRole("tab", { name: t("service.tab_catalog"), exact: true }).click();
  const lists = bar.getByRole("group", { name: t("service.tab_catalog"), exact: true }).getByRole("button");
  await expect(lists).toHaveText(["works", "sets", "rates", "fits", "maintenance"].map((key) => t(`service.list_${key}`)));
  await expect(page.getByTestId("work-catalog")).toContainText("Замена масла");
  // The rate of the company is in force in a location until it has its own.
  await bar.getByRole("button", { name: t("service.list_rates"), exact: true }).click();
  const rates = page.getByTestId("service-rates").locator(".catalog-row");
  await expect(rates).toHaveCount(3);
  await expect(rates.first()).toContainText(t("service.rate_none"));
  const setRate = async (name: string, value: string) => {
    await page.getByRole("button", { name: `${t("common.edit")}: ${name}`, exact: true }).click();
    await window.getByRole("textbox").fill(value);
    expect(await violations(page)).toEqual([]);
    await press(t("common.save"));
    await expect(window).toHaveCount(0);
  };
  await setRate(t("service.company_rate"), "800");
  await setRate("Патонг", "950");
  await expect(rates.first()).toContainText(t("service.rate_per_hour", { sum: "800", currency: "THB" }));
  await expect(rates.filter({ hasText: "Пхукет" })).toContainText(t("service.rate_inherited"));
  await expect(rates.filter({ hasText: "Патонг" })).toContainText(t("service.rate_per_hour", { sum: "950", currency: "THB" }));

  // The settings: every service location with its posts, and the act.
  await tabs.getByRole("tab", { name: t("service.tab_settings"), exact: true }).click();
  const places = page.getByTestId("post-place");
  await expect(places).toHaveCount(2);
  const place = places.filter({ hasText: "Пхукет" });
  await place.getByRole("button", { name: `${t("service.add_post")}: Пхукет`, exact: true }).click();
  await window.getByLabel(t("service.post_name")).fill("Подъёмник");
  expect(await violations(page)).toEqual([]);
  await press(t("service.add_post"));
  await expect(window).toHaveCount(0);
  await expect(place).toContainText("Подъёмник");
  await expect(places.filter({ hasText: "Патонг" })).not.toContainText("Подъёмник");
  await place.getByRole("button", { name: `${t("common.edit")}: Подъёмник`, exact: true }).click();
  await window.getByLabel(t("service.post_name")).fill("Подъёмник 1");
  await press(t("common.save"));
  await expect(place).toContainText("Подъёмник 1");
  await place.getByRole("button", { name: `${t("common.edit")}: Подъёмник 1`, exact: true }).click();
  await press(t("service.archive"));
  await expect(window).toHaveCount(0);
  await expect(place.locator(".badge")).toHaveText(t("tariffs.archived"));
  expect(await violations(page)).toEqual([]);
  await bar.getByRole("button", { name: t("documents.service_act_title"), exact: true }).click();
  await expect(page.getByText(t("documents.service_act_required"))).toBeVisible();

  // Both buttons of the section are of one look; the operation is begun in a window over it.
  await tabs.getByRole("tab", { name: t("service.tab_work"), exact: true }).click();
  const begin = bar.getByRole("link", { name: t("service.new_operation"), exact: true });
  const look = (el: Element) => [getComputedStyle(el).backgroundColor, getComputedStyle(el).color].join();
  expect(await bar.getByRole("button", { name: t("service.accept"), exact: true }).evaluate(look)).toBe(await begin.evaluate(look));
  await begin.click();
  await expect(window.getByRole("heading", { name: t("service.new_operation"), exact: true })).toBeVisible();
  await expect(page).toHaveURL(/tab=work/);
  expect(await violations(page)).toEqual([]);
  await window.getByRole("combobox", { name: t("service.location"), exact: true }).selectOption(s.location);
  await window.getByRole("combobox", { name: t("service.vehicle"), exact: true }).selectOption(s.vehicle);
  await window.getByRole("checkbox", { name: t("orders.internal_order") }).check();
  await window.getByLabel(t("service.reason")).fill("Стук справа");
  await press(t("service.create_operation"));
  await expect(page).toHaveURL(/\/service\/operations\/[0-9a-f-]{36}$/);
  await expect(window).toHaveCount(0);
  // «Back» leads to the section the window stood over.
  await page.goBack();
  await expect(page).toHaveURL(/tab=work/);

  // From the window of an order it stands over that window and belongs to the order; from the card
  // of a vehicle it knows the vehicle.
  await page.goto(`${s.base}/orders`);
  await page.getByRole("link", { name: "№ 1", exact: true }).first().click();
  await window.getByRole("link", { name: `+ ${t("orders.add_work")}`, exact: true }).click({ timeout: 10_000 });
  const over = page.getByRole("dialog", { name: t("service.new_operation"), exact: true });
  await expect(over.getByText(t("service.to_existing_order"))).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(over).toHaveCount(0);
  await expect(window).toHaveCount(1);
  await page.goto(`${s.base}/vehicles/${s.vehicle}?tab=service`);
  await page.getByRole("link", { name: t("service.new_operation"), exact: true }).click();
  await expect(over.getByRole("combobox", { name: t("service.vehicle"), exact: true })).toHaveValue(s.vehicle);
  await page.keyboard.press("Escape");

  // On a page, where the profile says so.
  await ok(page, "PATCH", "/me", { list_looks: { cards: { open: "page" } } });
  await page.goto(`${s.base}/service`);
  await begin.click();
  await expect(page).toHaveURL(/\/service\/operations\/new$/);
  await expect(window).toHaveCount(0);

  // On a phone the tabs are read without moving the page sideways.
  await page.setViewportSize({ width: 390, height: 844 });
  for (const path of ["tab=zones", "tab=catalog", "tab=catalog&list=rates", "tab=settings", "tab=settings&list=act"]) {
    await page.goto(`${s.base}/service?${path}`);
    await expect(bar).toBeVisible();
    await expect(page.locator(".card").first()).toBeVisible();
    expect(await sideScroll(page), path).toBe(0);
  }
});
