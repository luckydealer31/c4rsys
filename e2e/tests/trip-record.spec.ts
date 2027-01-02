import { expect, test, type Locator } from "@playwright/test";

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
  // A date with its time is one field of ours: the whole moment may be put into its first part.
  await expect(win.locator('input[type="datetime-local"]')).toHaveCount(0);
  const moments = win.locator(".date-field.with-time");
  const dates = { nth: (i: number) => moments.nth(i).locator("input").first() };
  const ago = (value: string, hours: number) => new Date(Date.parse(`${value}:00Z`) - hours * 3600_000).toISOString().slice(0, 16);
  const planned = (await moments.nth(0).getAttribute("data-value")) ?? "";
  expect(planned).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/);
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
  // A click anywhere in the line opens the window of the trip, and the line shows its end too
  // (customer's remark of 02.01.2027).
  await expect(page.locator("table thead th")).toContainText([t("trips.start_column"), t("trips.end_column")]);
  await rows.first().locator("td").nth(1).click();
  await expect(page.getByRole("dialog")).toContainText("Пхукет");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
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

  // The trip opens in its window over the card; its history is not shown until its tab is
  // opened, its correction — until the editing is started (customer's remarks of 16.12.2026).
  await rows.filter({ hasText: "Пхукет → Чалонг" }).getByRole("link").click();
  const trip = page.getByRole("dialog");
  await expect(trip).toContainText("Пхукет → Чалонг");
  await expect(trip).not.toContainText(t("actions.delivery_created"));
  await expect(trip.getByRole("button", { name: t("common.save"), exact: true })).toHaveCount(0);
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

  // Customer's remark of 16.12.2026: a running trip is ended by one button; pressed, it asks when
  // and how. A route that was not finished is one of the results, explained by its comment; the
  // trip is «completed», not in a state of its own.
  const soon = (m: number) => new Date(Date.now() + m * 60_000).toISOString();
  const going = (
    await ok(page, "POST", `/c/${s.cmp}/deliveries`, {
      vehicle_card_id: s.vehicle,
      to: { kind: "other", address: "Ката" },
      driver_id: me,
      planned_start: soon(30),
      planned_end: soon(90),
    })
  ).delivery as { id: string; version: number };
  await ok(page, "POST", `/c/${s.cmp}/deliveries/${going.id}/start`, { expected_version: going.version, actual_start: minutesAgo(2) });
  await page.goto(`${s.base}/trips/${going.id}`);
  const run = page.getByRole("dialog");
  await expect(run).toContainText(t("trips.state_in_transit"));
  // A trip in transit is edited too (customer's decision of 17.12.2026): the same button, the
  // tab of the editing; where it goes is changed, and the trip stays in transit.
  await run.locator(".tabs-bar").getByRole("button", { name: t("trips.edit_button"), exact: true }).click();
  await expect(run.locator(".tabs button").first()).toHaveText(t("trips.tab_edit"));
  const fix = run.locator(".trip-wide");
  const saveFix = fix.getByRole("button", { name: t("common.save"), exact: true });
  await expect(saveFix).toBeDisabled();
  await expect(fix.locator("label.field", { hasText: t("trips.actual_start") })).toBeVisible();
  await expect(fix.locator("label.field", { hasText: t("trips.driver") })).toBeVisible();
  // In the editing the history stays a sign at the right of the state, not a tab.
  await expect(run.locator(".tabs button")).toHaveText([t("trips.tab_edit")]);
  await expect(run.locator(".page-head").getByRole("button", { name: t("trips.history"), exact: true })).toBeVisible();
  await fix.locator("label.field", { hasText: t("trips.address") }).locator("input").fill("Ката, пляж");
  await saveFix.click();
  await expect(run.locator(".tabs button").first()).toHaveText(t("trips.tab_trip"));
  await expect(run).toContainText("Ката, пляж");
  await expect(run).toContainText(t("trips.state_in_transit"));
  await expect(run.locator(".trip-end")).toHaveCount(0);
  await run.getByRole("button", { name: t("trips.finish"), exact: true }).click();
  const end = run.locator(".trip-end");
  const finish = end.getByRole("button", { name: t("trips.finish_button"), exact: true });
  await expect(finish).toBeEnabled();
  // The button stands in the line of the fields (customer's remark of 16.12.2026).
  const middle = async (box: Locator) => {
    const b = (await box.boundingBox())!;
    return b.y + b.height / 2;
  };
  expect(Math.abs((await middle(end.locator("select"))) - (await middle(finish)))).toBeLessThan(3);
  await end.locator("select").selectOption({ label: t("trips.result_route_unfinished") });
  await expect(finish).toBeDisabled();
  await end.locator("label.field", { hasText: t("trips.comment") }).locator("input").fill("Сломалось в пути");
  await finish.click();
  await expect(run).toContainText(t("trips.state_completed"));
  await expect(run).toContainText(t("trips.result_route_unfinished"));
  await expect(run).toContainText("Сломалось в пути");
  // A completed trip is edited as a planned one (customer's remark of 16.12.2026): the button
  // «Edit» at the right of the state, the tab of the trip becomes the tab of the editing — the
  // actual times and the result, with a reason, and the annulment; there is no tab «Correction».
  // The history is a tab of the same window (customer's decision of 16.12.2026).
  const edit = run.locator(".tabs-bar").getByRole("button", { name: t("trips.edit_button"), exact: true });
  const tabNames = run.locator(".tabs button");
  await expect(tabNames).toHaveText([t("trips.tab_trip")]);
  // A finished trip takes a new expense only while it is edited (customer's remark of 17.12.2026).
  const addExpense = run.getByRole("button", { name: t("common.add"), exact: true });
  await expect(addExpense).toHaveCount(0);
  await expect(run.getByRole("button", { name: t("trips.expense_cancel"), exact: true })).toHaveCount(0);
  await edit.click();
  await expect(tabNames).toHaveText([t("trips.tab_edit")]);
  await expect(addExpense).toBeVisible();
  await expect(edit).toHaveCount(0);
  // The editing is the editing alone: the annulment is not in it; its reason is named.
  await expect(run.getByRole("button", { name: t("trips.annul_button"), exact: true })).toHaveCount(0);
  await expect(run.locator("label.field", { hasText: t("trips.correction_reason") })).toBeVisible();
  await expect(run.getByRole("button", { name: t("common.save"), exact: true })).toBeDisabled();
  await expect(run.locator("dl.facts")).toHaveCount(0);
  await run.locator(".trip-wide").getByRole("button", { name: t("common.cancel"), exact: true }).click();
  await expect(tabNames).toHaveText([t("trips.tab_trip")]);
  await expect(run.locator("dl.facts")).toBeVisible();
  // Saved with its reason, the window is back on the trip.
  await edit.click();
  await run.locator("label.field", { hasText: t("trips.comment") }).locator("input").fill("Сломалось у Каты");
  await run.locator("label.field", { hasText: t("trips.correction_reason") }).locator("input").fill("Уточнение");
  await run.getByRole("button", { name: t("common.save"), exact: true }).click();
  await expect(tabNames).toHaveText([t("trips.tab_trip")]);
  await expect(run.locator("dl.facts")).toContainText("Сломалось у Каты");
  // The annulment is a button under the trip; pressed, it asks for the reason — and is left.
  // It stands at the right, under the trip (customer's remark of 17.12.2026).
  const annulButton = run.getByRole("button", { name: t("trips.annul_button"), exact: true });
  const annulBox = (await annulButton.boundingBox())!;
  const windowBox = (await run.locator(".trip-window").boundingBox())!;
  expect(windowBox.x + windowBox.width - (annulBox.x + annulBox.width)).toBeLessThan(4);
  await annulButton.click();
  await expect(run).toContainText(t("trips.annul"));
  await expect(run.locator(".tick-cross").getByRole("button", { name: t("common.confirm"), exact: true })).toBeDisabled();
  await run.locator(".tick-cross").getByRole("button", { name: t("common.cancel"), exact: true }).click();
  await expect(annulButton).toBeVisible();
  // The history is a sign at the right of the state (customer's decision of 17.12.2026).
  await run.locator(".page-head").getByRole("button", { name: t("trips.history"), exact: true }).click();
  // With the history open the tab is named by it, the editing is not offered, and the sign
  // gives place to the way back to the trip (customer's remark of 17.12.2026).
  await expect(run.locator(".tabs button")).toHaveText([t("trips.history")]);
  await expect(run.getByRole("button", { name: t("trips.edit_button"), exact: true })).toHaveCount(0);
  await expect(run.locator(".page-head").getByRole("button", { name: t("trips.history"), exact: true })).toHaveCount(0);
  await expect(run).toContainText(t("actions.delivery_created"));
  // Only the history scrolls: the title with the state and the way back, the tab and the names
  // of the columns stand still (customer's remark of 17.12.2026).
  await page.setViewportSize({ width: 1280, height: 420 });
  await run.locator(".trip-journal").evaluate((el) => el.scrollTo(0, el.scrollHeight));
  expect(await run.locator(".trip-journal").evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
  expect(await run.locator(".modal-body").evaluate((el) => el.scrollTop)).toBe(0);
  await expect(run.locator(".page-head").getByRole("button", { name: t("trips.back_to_trip"), exact: true })).toBeInViewport();
  await expect(run.locator(".tabs button")).toBeInViewport();
  await expect(run.locator(".trip-journal thead th").first()).toBeInViewport();
  await expect(run.locator(".trip-journal tbody tr").last()).toBeInViewport();
  await page.setViewportSize({ width: 1280, height: 720 });
  await expect(run).toContainText(t("actions.delivery_completed"));
  // The last change stands first; the creation of the trip is at the bottom.
  await expect(run.locator(".trip-journal tbody tr").last()).toContainText(t("actions.delivery_created"));
  await expect(run.locator(".trip-journal tbody tr").first()).not.toContainText(t("actions.delivery_created"));
  // The corrected comment is in the history with its former words; a time that was not touched
  // is not written as changed.
  await expect(run.locator(".trip-journal tbody tr").first()).toContainText("Сломалось у Каты");
  await expect(run.locator(".trip-journal tbody tr").first()).toContainText("Сломалось в пути");
  await expect(run.locator(".trip-journal tbody tr").first()).not.toContainText("actual_start");
  await expect(annulButton).toHaveCount(0);
  await run.locator(".page-head").getByRole("button", { name: t("trips.back_to_trip"), exact: true }).click();
  await expect(run.locator(".tabs button")).toHaveText([t("trips.tab_trip")]);
  await expect(run.locator("dl.facts")).toBeVisible();
  await expect(page).toHaveURL(/\/rentals\?/);
  // The state in the list, pressed, opens the window at the action: here the editing.
  await page.keyboard.press("Escape");
  await expect(run).toHaveCount(0);
  await page
    .locator("table tbody tr")
    .first()
    .getByRole("button", { name: t("rentals.park_state_actions", { state: t("trips.state_completed") }), exact: true })
    .click();
  await expect(page.getByRole("menuitem")).toHaveText([t("trips.edit_button"), t("trips.annul_button")]);
  await page.getByRole("menuitem", { name: t("trips.annul_button"), exact: true }).click();
  // …the annulment: its own form, not the editing — and the trip is annulled by it.
  await expect(run.locator(".tabs button")).toHaveText([t("trips.tab_trip")]);
  await expect(run).toContainText(t("trips.annul"));
  await run.locator("label.field", { hasText: t("trips.reason") }).locator("input").fill("Внесена по ошибке");
  await run.locator(".tick-cross").getByRole("button", { name: t("common.confirm"), exact: true }).click();
  await expect(run.locator(".page-head")).toContainText(t("trips.state_annulled"));
  await expect(run.getByRole("button", { name: t("trips.edit_button"), exact: true })).toHaveCount(0);
  // An annulled trip is not edited, so no expense is added to it (customer's remark of 17.12.2026).
  await expect(run.getByRole("button", { name: t("common.add"), exact: true })).toHaveCount(0);
  await expect(run.getByRole("button", { name: t("trips.expense_cancel"), exact: true })).toHaveCount(0);

  // The list of trips (customer's remark of 16.12.2026): the names of its columns stand in one
  // line, with a choice in them or without; the end of a trip and its order are columns; the
  // vehicles are chosen from the heading of their column, as the drivers and the states.
  await page.keyboard.press("Escape");
  const forza = ((await ok(page, "POST", `/c/${s.cmp}/vehicles`, { name: "Honda Forza", location_id: s.location, odometer_unit: "km" })).vehicle as { id: string }).id;
  await ok(page, "POST", `/c/${s.cmp}/deliveries`, {
    vehicle_card_id: forza,
    to: { kind: "other", address: "Ката" },
    planned_start: soon(120),
    planned_end: soon(180),
  });
  await page.goto(`${s.base}/rentals?tab=trips`);
  const listed = page.locator("table tbody tr");
  await expect(listed).toHaveCount(5);
  const heads = page.locator("table thead th");
  await expect(heads).toHaveText([
    t("rentals.number_column"),
    t("trips.vehicle"),
    t("trips.route"),
    t("trips.start_column"),
    t("trips.end_column"),
    t("trips.driver"),
    t("trips.order"),
    t("orders.state"),
  ]);
  const middles = await heads.evaluateAll((cells) =>
    cells.map((cell) => {
      const range = document.createRange();
      range.selectNodeContents(cell);
      const box = range.getBoundingClientRect();
      return box.top + box.height / 2;
    }),
  );
  expect(Math.max(...middles) - Math.min(...middles)).toBeLessThan(3);
  await expect(listed.first()).toContainText(t("trips.order_internal"));
  // A state that is pressed looks as a state, not as a filled button.
  const plain = listed.nth(2).locator(".badge-button");
  await expect(plain).toHaveText(t("trips.state_completed"));
  expect(await plain.evaluate((badge) => getComputedStyle(badge).backgroundColor)).toBe("rgba(0, 0, 0, 0)");
  await page.locator("table thead").getByRole("button", { name: t("trips.vehicle"), exact: true }).click();
  await page.getByRole("checkbox", { name: "Honda Forza", exact: true }).check();
  await expect(listed).toHaveCount(1);
  await expect(listed).toContainText("Honda Forza");
});
