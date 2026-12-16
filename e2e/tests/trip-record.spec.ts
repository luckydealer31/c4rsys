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
  // No switch: whether the trip is planned or has happened is told by its dates.
  await expect(win.getByText(t("trips.planned_start"), { exact: true })).toBeVisible();
  await expect(win.getByText(t("trips.done_note"), { exact: true })).toHaveCount(0);
  await expect(win.locator("label.field").filter({ has: page.getByText(t("trips.vehicle"), { exact: true }) }).locator("select")).toHaveValue(s.vehicle);
  // The end in the past — it has happened: the actual times instead of the plan, the driver is
  // needed, the employee is the first in the list.
  const dates = win.locator('input[type="datetime-local"]');
  const ago = (value: string, hours: number) => new Date(Date.parse(`${value}:00Z`) - hours * 3600_000).toISOString().slice(0, 16);
  const planned = await dates.nth(0).inputValue();
  const setPast = async () => {
    await dates.nth(0).fill(ago(planned, 3));
    await dates.nth(1).fill(ago(planned, 2));
  };
  await setPast();
  await expect(win.getByText(t("trips.done_note"), { exact: true })).toBeVisible();
  await expect(win.getByText(t("trips.actual_start"), { exact: true })).toBeVisible();
  await expect(win.getByText(t("trips.planned_start"), { exact: true })).toHaveCount(0);
  const submit = win.getByRole("button", { name: t("trips.record"), exact: true });
  await expect(submit).toBeDisabled();
  const driver = win.locator("label.field").filter({ has: page.getByText(t("trips.driver"), { exact: true }) }).locator("select");
  await expect(driver.locator("option").nth(1)).toHaveText(t("trips.driver_me", { name: "Анна Петрова" }));
  await driver.selectOption({ index: 1 });
  const points = win.locator(".trip-point");
  await expect(points.nth(0).locator("select")).toBeDisabled();
  await points.nth(1).locator("select").selectOption(chalong);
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
  await dates.nth(0).fill(ago(planned, 1.6));
  await dates.nth(1).fill(ago(planned, 1.2));
  await driver.selectOption({ index: 1 });
  await points.nth(1).locator("select").selectOption(chalong);
  await expect(win.getByText(t("trips.round_note"), { exact: true })).toBeVisible();
  await expect(win.getByText(t("trips.later_note"), { exact: true })).toHaveCount(0);

  // Customer's decision of 15.12.2026: a trip earlier than the one entered leaves the location
  // the vehicle was in then, and could only end in it — the next trip left that location.
  await dates.nth(0).fill(ago(planned, 6));
  await dates.nth(1).fill(ago(planned, 5));
  await expect(win.getByText(t("trips.later_note"), { exact: true })).toBeVisible();
  await expect(points.nth(0).locator("select")).not.toHaveValue(chalong);
  await expect(points.nth(1).locator("select")).toBeDisabled();
  await expect(points.nth(1).locator("select")).toHaveValue(await points.nth(0).locator("select").inputValue());
  await submit.click();
  await expect(win).toHaveCount(0);
  await expect(rows).toHaveCount(2);
  await expect(page.locator("table tbody")).toContainText("Пхукет → и обратно");
  const still = (await ok(page, "GET", `/c/${s.cmp}/vehicles/${s.vehicle}`)).vehicle as { location_id: string };
  expect(still.location_id).toBe(chalong);

  // The trip opens in its window over the card, with its history by a button.
  await rows.filter({ hasText: "Пхукет → Чалонг" }).getByRole("link").click();
  const trip = page.getByRole("dialog");
  await expect(trip).toContainText("Пхукет → Чалонг");
  await trip.getByRole("button", { name: t("trips.history"), exact: true }).click();
  await expect(trip).toContainText(t("actions.delivery_created"));
  await expect(trip).toContainText(t("actions.delivery_completed"));
  await page.keyboard.press("Escape");
  await expect(page).toHaveURL(/vehicles/);

  // Customer's remark of 16.12.2026: left by its last trip at another address of its location,
  // the vehicle is taken from that address in the next trip.
  const me = ((await ok(page, "GET", `/c/${s.cmp}/deliveries/drivers`)).drivers as { id: string }[])[0].id;
  const minutesAgo = (m: number) => new Date(Date.now() - m * 60_000).toISOString();
  await ok(page, "POST", `/c/${s.cmp}/deliveries/record`, {
    vehicle_card_id: s.vehicle,
    to: { kind: "other", address: "Раваи, вилла 5" },
    driver_id: me,
    actual_start: minutesAgo(30),
    actual_end: minutesAgo(10),
    result: "handed_to_client",
  });
  await page.reload();
  await page.getByRole("button", { name: t("trips.new"), exact: true }).click();
  await expect(points.nth(0).locator("input")).toHaveValue("Раваи, вилла 5");
  await page.keyboard.press("Escape");

  // The same window in the section of trips; the start of an entered trip is its actual one.
  await page.goto(`${s.base}/rentals?tab=trips`);
  await expect(page.locator("table tbody tr")).toHaveCount(3);
  await expect(page.locator("table tbody tr").first()).not.toContainText("—");
});
