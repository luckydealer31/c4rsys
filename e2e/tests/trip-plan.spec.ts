import { expect, test } from "@playwright/test";

import { bangkokIso, createCompany, ok, registerUser, uniqueEmail, waitForServer } from "../lib/api";
import { t } from "../lib/i18n";

// Customer's decisions of 14.12.2026: the delivery services are a list of «Tariffs and services»;
// the form of a new trip asks whether it goes to an order of a client; a trip may be planned
// from a location the vehicle is expected in by its start.
test("a trip is planned to an order and from another location", async ({ page }) => {
  await waitForServer(page);
  await registerUser(page, uniqueEmail("trip"), "Анна", "Петрова");
  const s = await createCompany(page);
  const chalong = ((await ok(page, "POST", `/c/${s.cmp}/locations`, { name: "Чалонг" })).location as { id: string }).id;
  const booked = (
    await ok(page, "POST", `/c/${s.cmp}/bookings`, {
      vehicle_card_id: s.vehicle,
      tariff_id: s.tariff,
      client_id: s.client,
      issue_location_id: s.location,
      planned_start: bangkokIso(5, "10:00"),
      planned_end: bangkokIso(6, "10:00"),
    })
  ).rental as { order_id: string };
  const order = (await ok(page, "GET", `/c/${s.cmp}/orders/${booked.order_id}`)).order as { number: number };

  // The delivery services: the third list of «Tariffs and services», blocks as the others.
  await page.goto(`${s.base}/rentals?tab=catalog`);
  const lists = page.getByRole("group", { name: t("rentals.tab_catalog"), exact: true }).getByRole("button");
  await lists.nth(2).click();
  await expect(lists.nth(2)).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByText(t("trips.no_services"), { exact: true })).toBeVisible();
  const actions = page.locator(".section-actions").getByRole("link");
  await expect(actions).toHaveText([t("trips.new_service")]);
  // A new one is filled in a window over the list.
  await actions.click();
  const win = page.getByRole("dialog");
  await win.getByRole("textbox").first().fill("Аэропорт");
  await win.getByRole("textbox").nth(1).fill("800");
  await win.getByRole("button", { name: t("trips.add_service"), exact: true }).click();
  await expect(win).toHaveCount(0);
  const tiles = page.getByTestId("catalog-delivery").locator(".catalog-tile");
  // The block shows the name and the price.
  await expect(tiles).toHaveText(["Аэропорт800 THB"]);
  await expect(lists.nth(2)).toHaveAttribute("aria-pressed", "true");
  // The block opens the service: its price is changed there, and it goes to the archive.
  await tiles.first().click();
  await expect(win.getByRole("textbox").nth(1)).toHaveValue("800");
  await win.getByRole("textbox").nth(1).fill("900");
  await win.getByRole("button", { name: t("common.save"), exact: true }).click();
  await expect(win).toHaveCount(0);
  await tiles.first().click();
  await expect(win.getByRole("textbox").nth(1)).toHaveValue("900");
  await page.keyboard.press("Escape");
  await expect(win).toHaveCount(0);
  // The old address of the catalogue leads here.
  await page.goto(`${s.base}/trips/services`);
  await expect(tiles).toHaveText(["Аэропорт900 THB"]);

  // A new trip: the order is chosen in the form — none (the internal order of the company) or an
  // open order of a client.
  await page.goto(`${s.base}/trips/new`);
  const field = (label: string) => page.locator("label.field").filter({ has: page.locator(":scope > span", { hasText: label }) });
  const orderField = field(t("trips.order"));
  await expect(orderField.locator("option")).toHaveText([t("trips.no_order"), `№ ${order.number}`]);
  await expect(orderField).toContainText(t("trips.internal_hint"));
  await expect(field(t("trips.service"))).toHaveCount(0);
  await orderField.locator("select").selectOption({ label: `№ ${order.number}` });
  // In an order of a client the delivery service and the price are asked.
  await expect(field(t("trips.service")).locator("option")).toHaveText([t("trips.price_by_hand"), /Аэропорт/]);
  await expect(orderField).not.toContainText(t("trips.internal_hint"));
  await orderField.locator("select").selectOption({ label: t("trips.no_order") });
  await expect(field(t("trips.service"))).toHaveCount(0);

  // Where from: the location of the vehicle, or another one it is expected in by the start.
  await expect(field(t("trips.from_place"))).toHaveCount(0);
  await field(t("trips.vehicle")).locator("select").selectOption(s.vehicle);
  const fromField = field(t("trips.from_place"));
  await expect(fromField.locator("select")).toHaveValue(s.location);
  await expect(fromField.locator("option")).toHaveText([t("trips.from_here", { place: "Пхукет" }), "Чалонг"]);
  await expect(fromField.locator("small")).toHaveCount(0);
  const toField = field(t("trips.location"));
  await expect(toField.locator("option")).toHaveText(["—", "Чалонг"]);
  await fromField.locator("select").selectOption(chalong);
  await expect(fromField.locator("small")).toHaveText(t("trips.from_ahead", { now: "Пхукет", place: "Чалонг" }));
  await expect(toField.locator("option")).toHaveText(["—", "Пхукет"]);
  await toField.locator("select").selectOption(s.location);
  await page.getByRole("button", { name: t("trips.create"), exact: true }).click();
  await expect(page.getByRole("main")).toContainText("Чалонг → Пхукет");
  // The vehicle is still in «Пхукет»: the trip does not start until it is bound to «Чалонг».
  const made = ((await ok(page, "GET", `/c/${s.cmp}/deliveries`)).deliveries as { id: string; version: number; is_internal: boolean }[])[0]!;
  expect(made.is_internal).toBe(true);
  const me = ((await ok(page, "GET", `/c/${s.cmp}/deliveries/drivers`)).drivers as { id: string }[])[0]!.id;
  const assigned = (await ok(page, "POST", `/c/${s.cmp}/deliveries/${made.id}/assign`, { expected_version: made.version, driver_id: me }))
    .delivery as { version: number };
  await page.reload();
  await page.getByRole("button", { name: t("trips.start_button"), exact: true }).click();
  await expect(page.getByRole("alert")).toHaveText(t("errors.vehicle_location_mismatch"));
  expect(assigned.version).toBeGreaterThan(made.version);
});
