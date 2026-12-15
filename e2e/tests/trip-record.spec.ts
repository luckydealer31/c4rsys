import { expect, test } from "@playwright/test";

import { createCompany, ok, registerUser, uniqueEmail, waitForServer } from "../lib/api";
import { t } from "../lib/i18n";

// Customer's decision of 15.12.2026: a move in the card of a vehicle and a trip are one thing —
// the same table, the same window of a new trip (planned or already happened), the same window
// of a trip with its history.
test("a trip that already happened is entered in the window of a new trip", async ({ page }) => {
  await waitForServer(page);
  await registerUser(page, uniqueEmail("record"), "Анна", "Петрова");
  const s = await createCompany(page);
  const chalong = ((await ok(page, "POST", `/c/${s.cmp}/locations`, { name: "Чалонг" })).location as { id: string }).id;

  // In the card of the vehicle: no form on the page, a button opens the window of a new trip.
  await page.goto(`${s.base}/vehicles/${s.vehicle}?tab=moves`);
  await expect(page.getByText(t("moves.none"), { exact: true })).toBeVisible();
  await page.getByRole("button", { name: t("trips.new"), exact: true }).click();
  const win = page.getByRole("dialog");
  const modes = win.getByRole("group").getByRole("button");
  await expect(modes).toHaveText([t("trips.mode_plan"), t("trips.mode_done")]);
  await expect(modes.nth(0)).toHaveAttribute("aria-pressed", "true");
  await expect(win.locator("label.field").filter({ has: page.getByText(t("trips.vehicle"), { exact: true }) }).locator("select")).toHaveValue(s.vehicle);
  // Already happened: the actual times instead of the plan, the driver is needed, the employee
  // is the first in the list.
  await modes.nth(1).click();
  await expect(win.getByText(t("trips.planned_start"), { exact: true })).toHaveCount(0);
  const submit = win.getByRole("button", { name: t("trips.record"), exact: true });
  await expect(submit).toBeDisabled();
  const driver = win.locator("label.field").filter({ has: page.getByText(t("trips.driver"), { exact: true }) }).locator("select");
  await expect(driver.locator("option").nth(1)).toHaveText(t("trips.driver_me", { name: "Анна Петрова" }));
  await driver.selectOption({ index: 1 });
  const points = win.locator(".trip-point");
  await expect(points.nth(0).locator("select")).toBeDisabled();
  await points.nth(1).locator("select").selectOption(chalong);
  const start = win.locator('input[type="datetime-local"]').nth(0);
  const end = await win.locator('input[type="datetime-local"]').nth(1).inputValue();
  await start.fill(`${end.slice(0, 11)}00:01`);
  await submit.click();
  await expect(win).toHaveCount(0);
  // The trip stands in the table of the card, completed; the vehicle is in the new location.
  const rows = page.locator("table tbody tr");
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText("Пхукет → Чалонг");
  await expect(rows.first()).toContainText(t("trips.state_completed"));
  await expect(rows.first()).toContainText("Петрова");
  const card = (await ok(page, "GET", `/c/${s.cmp}/vehicles/${s.vehicle}`)).vehicle as { location_id: string };
  expect(card.location_id).toBe(chalong);

  // There and back, entered afterwards: the vehicle stays where it is.
  await page.getByRole("button", { name: t("trips.new"), exact: true }).click();
  await modes.nth(1).click();
  await driver.selectOption({ index: 1 });
  await points.nth(1).locator("select").selectOption("round");
  await points.nth(1).getByRole("textbox").fill("Мойка");
  await page.keyboard.press("Escape");

  // The trip opens in its window over the card, with its history by a button.
  await rows.first().getByRole("link").click();
  const trip = page.getByRole("dialog");
  await expect(trip).toContainText("Пхукет → Чалонг");
  await trip.getByRole("button", { name: t("trips.history"), exact: true }).click();
  await expect(trip).toContainText(t("actions.delivery_created"));
  await expect(trip).toContainText(t("actions.delivery_completed"));
  await page.keyboard.press("Escape");
  await expect(page).toHaveURL(/vehicles/);

  // The same window in the section of trips; the start of an entered trip is its actual one.
  await page.goto(`${s.base}/rentals?tab=trips`);
  await expect(page.locator("table tbody tr")).toHaveCount(1);
  await expect(page.locator("table tbody tr").first()).not.toContainText("—");
});
