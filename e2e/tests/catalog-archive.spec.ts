import { expect, test } from "@playwright/test";

import { createCompany, ok, registerUser, uniqueEmail, waitForServer } from "../lib/api";
import { t } from "../lib/i18n";

// Customer's decision of 18.11.2026: the archived tariffs and services are not listed in
// «Tariffs and services» until they are switched on — with time there are many of them.
test("archived tariffs are listed only when switched on", async ({ page }) => {
  await waitForServer(page);
  await registerUser(page, uniqueEmail("catalog"), "Анна", "Петрова");
  const s = await createCompany(page);
  await page.goto(`${s.base}/rentals?tab=catalog`);
  // The tariffs and the services stand under tabs of their own, as blocks with the name and the
  // way of charging only — no prices (customer's decision of 14.12.2026).
  const lists = page.getByRole("group", { name: t("rentals.tab_catalog"), exact: true }).getByRole("button");
  // The third list is the delivery services (customer's decision of 14.12.2026).
  await expect(lists).toHaveText([t("settings.tariffs"), t("rentals.tab_services"), t("rentals.catalog_delivery")]);
  await expect(lists.first()).toHaveAttribute("aria-pressed", "true");
  const tariffs = page.getByTestId("catalog-tariffs");
  await expect(tariffs.locator("a.catalog-tile")).toHaveText([/Сутки/]);
  await expect(tariffs.locator("a.catalog-tile").first()).toContainText(t("tariffs.kind_from_issue"));
  await expect(tariffs).not.toContainText("THB");
  await lists.nth(1).click();
  await expect(page.getByTestId("catalog-tariffs")).toHaveCount(0);
  // The company has no services yet.
  await expect(page.getByTestId("catalog-services").locator("a.catalog-tile")).toHaveCount(0);
  await expect(page.getByText(t("services.none"), { exact: true })).toBeVisible();
  await lists.first().click();
  // Nothing is archived: there is nothing to switch on.
  await expect(page.getByRole("switch", { name: t("rentals.catalog_archived") })).toHaveCount(0);

  const old = (await ok(page, "POST", `/c/${s.cmp}/tariffs`, { name: "Старый", ranges: [{ from: 1, to: null }] }))
    .tariff as { id: string; version: number };
  await ok(page, "POST", `/c/${s.cmp}/tariffs/${old.id}/archive`, { expected_version: old.version });
  await page.reload();
  await expect(tariffs.locator("a.catalog-tile")).toHaveText([/Сутки/]);
  const archived = page.getByRole("switch", { name: t("rentals.catalog_archived") });
  await expect(archived).not.toBeChecked();
  // The last created tariff stands first; the archived one — after the others, though it is
  // newer than «Сутки» (customer's decision of 14.12.2026).
  await ok(page, "POST", `/c/${s.cmp}/tariffs`, { name: "Новый", ranges: [{ from: 1, to: null }] });
  await page.reload();
  await expect(tariffs.locator("a.catalog-tile")).toHaveText([/Новый/, /Сутки/]);
  await archived.check();
  await expect(tariffs.locator("a.catalog-tile")).toHaveText([/Новый/, /Сутки/, /Старый/]);
  const extra = (await ok(page, "GET", `/c/${s.cmp}/tariffs`)).tariffs as { id: string; version: number; name: string }[];
  const fresh = extra.find((x) => x.name === "Новый")!;
  await ok(page, "POST", `/c/${s.cmp}/tariffs/${fresh.id}/archive`, { expected_version: fresh.version });
  await page.reload();
  await archived.check();
  await expect(tariffs.locator("a.catalog-tile")).toHaveText([/Сутки/, /Новый/, /Старый/]);
  await archived.uncheck();
  await archived.check();
  await expect(tariffs.locator("a.catalog-tile")).toHaveCount(3);
  // Several blocks stand in one line.
  const [one, two] = await tariffs.locator("a.catalog-tile").evaluateAll((els) => els.map((el) => Math.round(el.getBoundingClientRect().top)));
  expect(one).toBe(two);
  await expect(tariffs.locator("a.catalog-tile", { hasText: "Старый" })).toContainText(t("tariffs.archived"));
  // An archived block is of the size of the others — its mark stands in the corner — and is
  // grey (customer's remark of 14.12.2026).
  const sizes = await tariffs.locator("a.catalog-tile").evaluateAll((els) => els.map((el) => `${Math.round(el.getBoundingClientRect().width)}x${Math.round(el.getBoundingClientRect().height)}`));
  expect(new Set(sizes).size, sizes.join(",")).toBe(1);
  await expect(tariffs.locator("a.catalog-tile.archived")).toHaveCount(2);
  await archived.uncheck();
  await expect(tariffs.locator("a.catalog-tile")).toHaveCount(1);

  // The wizard of a tariff asks what it is counted by: the minute, the hour, the day, the month;
  // the two ways of counting a day stand under «by the day» (customer's remark of 18.11.2026).
  await page.goto(`${s.base}/rentals/tariffs/new`);
  const next = page.getByRole("button", { name: t("wizard.next"), exact: true });
  await page.getByRole("textbox").last().fill("Месячный");
  await next.click();
  await page.getByRole("combobox").last().selectOption("THB");
  await next.click();
  await expect(page.getByRole("heading", { name: t("tariffs.billing"), exact: true })).toBeVisible();
  const kinds = ["minute", "hour", "day", "month"].map((k) => t(`tariffs.billing_${k}`));
  await expect(page.locator("input[name=billing]")).toHaveCount(4);
  for (const kind of kinds) await expect(page.getByRole("radio", { name: kind, exact: true })).toBeVisible();
  // Nothing is chosen beforehand, and the next step does not open until something is.
  for (const kind of kinds) await expect(page.getByRole("radio", { name: kind, exact: true })).not.toBeChecked();
  await expect(next).toBeDisabled();
  await page.getByRole("radio", { name: t("tariffs.billing_hour"), exact: true }).check();
  await expect(next).toBeEnabled();
  // A pressed mark has no square frame of a field around it.
  const hour = page.getByRole("radio", { name: t("tariffs.billing_hour"), exact: true });
  expect(await hour.evaluate((e) => getComputedStyle(e).outlineStyle)).toBe("none");
  // By the day: one of the two ways of counting a day is chosen by hand too; a set time is
  // asked only for the second one.
  await page.getByRole("radio", { name: t("tariffs.billing_day"), exact: true }).check();
  const ways = ["day_from_issue", "day_fixed_boundary"].map((k) => page.getByRole("radio", { name: t(`tariffs.${k}`), exact: true }));
  for (const way of ways) await expect(way).not.toBeChecked();
  await expect(next).toBeDisabled();
  await ways[0]!.check();
  await expect(next).toBeEnabled();
  await expect(page.getByLabel(t("tariffs.day_boundary"))).toHaveCount(0);
  await page.getByRole("radio", { name: t("tariffs.day_fixed_boundary"), exact: true }).check();
  await expect(page.getByLabel(t("tariffs.day_boundary"))).toHaveValue("12:00");
  // The explanation of the boundary stands under «i», not printed all the time.
  await expect(page.getByText(t("tariffs.day_boundary_hint"))).toHaveCount(0);
  await page.locator(".sub-choice").getByRole("note").hover();
  await expect(page.locator(".info-pop")).toHaveText(t("tariffs.day_boundary_hint"));
  await page.mouse.move(0, 0);
  await page.getByRole("radio", { name: t("tariffs.billing_month"), exact: true }).check();
  await expect(page.getByRole("radio", { name: t("tariffs.day_from_issue"), exact: true })).toHaveCount(0);

  // The price ranges (customer's decision of 18.11.2026): only «to» is typed; a range that got
  // its end is followed by the next one at once, from that value plus one and without an upper
  // bound. There is no button to add a range.
  await page.getByRole("radio", { name: t("tariffs.billing_minute"), exact: true }).check();
  await next.click();
  await expect(page.getByRole("heading", { name: t("tariffs.ranges"), exact: true })).toBeVisible();
  const from = page.getByRole("textbox", { name: t("tariffs.from", { unit: t("tariffs.short_minute") }), exact: true });
  const to = page.getByRole("textbox", { name: t("tariffs.to", { unit: t("tariffs.short_minute") }), exact: true });
  await expect(page.getByRole("button", { name: t("tariffs.add_range"), exact: true })).toHaveCount(0);
  await expect(from).toHaveCount(1);
  await expect(from.first()).toHaveValue("1");
  await expect(from.first()).toBeDisabled();
  await expect(to.first()).toHaveAttribute("placeholder", t("tariffs.no_limit"));
  await to.first().fill("60");
  await expect(from).toHaveCount(2);
  await expect(from.nth(1)).toHaveValue("61");
  await to.nth(1).fill("93");
  await expect(from.nth(2)).toHaveValue("94");
  await expect(to.nth(2)).toHaveValue("");
  await expect(next).toBeEnabled();
  // A new end of the first range moves the beginning of the second.
  await to.first().fill("45");
  await expect(from.nth(1)).toHaveValue("46");
  // A range that ends before it begins is marked, and the next step does not open.
  await to.nth(1).fill("40");
  await expect(to.nth(1)).toHaveAttribute("aria-invalid", "true");
  await expect(next).toBeDisabled();
  await to.nth(1).fill("93");
  // The end taken back, the range added after it goes with it.
  await to.nth(1).fill("");
  await expect(from).toHaveCount(2);
  await to.first().fill("");
  await expect(from).toHaveCount(1);
  await expect(next).toBeEnabled();

  // The vehicles and their prices (customer's remarks of 18.11.2026): the header says only
  // «Mileage included», the unit of the tariff is under «i»; inside the field of each vehicle
  // stands what its odometer counts in, the mile declined by the number, and inside the field of
  // the overage — the currency of the tariff per kilometre or mile.
  await ok(page, "POST", `/c/${s.cmp}/vehicles`, { name: "Ford Mustang", location_id: s.location, odometer_unit: "mi" });
  await page.reload();
  await page.getByRole("textbox").last().fill("Месячный");
  await next.click();
  await page.getByRole("combobox").last().selectOption("THB");
  await next.click();
  await page.getByRole("radio", { name: t("tariffs.billing_minute"), exact: true }).check();
  await next.click();
  await next.click();
  await next.click();
  const prices = page.locator("table.prices-table");
  const minute = t("tariffs.short_minute");
  await expect(prices.locator("thead")).toContainText(t("terms.included_short"));
  await expect(prices.locator("th", { hasText: t("terms.included_short") })).not.toContainText(minute);
  await page.getByRole("checkbox", { name: "Toyota Yaris" }).check();
  await page.getByRole("checkbox", { name: "Ford Mustang" }).check();
  const line = (name: string) => prices.locator("tbody tr", { hasText: name });
  await expect(line("Toyota Yaris").locator(".unit-field").first()).toHaveText(t("terms.km"));
  await expect(line("Toyota Yaris")).toContainText(t("terms.per_km", { currency: "THB" }));
  const miles = line("Ford Mustang").locator(".unit-field").first();
  await miles.locator("input").fill("300");
  await expect(miles).toHaveText(t("terms.mi_many"));
  await miles.locator("input").fill("2");
  await expect(miles).toHaveText(t("terms.mi_few"));
  await miles.locator("input").fill("1");
  await expect(miles).toHaveText(t("terms.mi_one"));
  await expect(line("Ford Mustang")).toContainText(t("terms.per_mi", { currency: "THB" }));
  // Every field of the table is of one width (customer's remark of 18.11.2026).
  const widths = await prices
    .locator("tbody tr")
    .first()
    .evaluate((tr) =>
      [...tr.querySelectorAll("td:not(:first-child)")].map((td) =>
        Math.round((td.querySelector(".unit-field") ?? td.querySelector("input"))!.getBoundingClientRect().width),
      ),
    );
  expect(new Set(widths).size, widths.join(",")).toBe(1);
  await expect(page.getByText(t("terms.included_hint"))).toHaveCount(0);
});
