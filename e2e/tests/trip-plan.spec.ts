import { expect, test, type Locator } from "@playwright/test";

import { bangkokIso, createCompany, ok, registerUser, uniqueEmail, waitForServer } from "../lib/api";
import { t } from "../lib/i18n";

// Customer's decisions of 14.12.2026: the delivery services are a list of «Tariffs and services»;
// the form of a new trip asks whether it goes to an order of a client; a trip may be planned
// from a location the vehicle is expected in by its start.
test("a trip is planned to an order and from another location", async ({ page, browser, baseURL }) => {
  await waitForServer(page);
  await registerUser(page, uniqueEmail("trip"), "Анна", "Петрова");
  const s = await createCompany(page);
  const chalong = ((await ok(page, "POST", `/c/${s.cmp}/locations`, { name: "Чалонг" })).location as { id: string }).id;
  await ok(page, "POST", `/c/${s.cmp}/cash-accounts`, { name: "Касса", type: "cash", currency: "THB" });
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

  // A new trip is filled in a window over the list of trips (customer's decision of
  // 14.12.2026); the old address of its page opens the window too.
  await page.goto(`${s.base}/trips/new`);
  const form = page.getByRole("dialog");
  await expect(form).toHaveAttribute("aria-label", t("trips.new"));
  await page.keyboard.press("Escape");
  await expect(form).toHaveCount(0);
  await page.locator(".section-actions").getByRole("link", { name: t("trips.new"), exact: true }).click();
  await expect(form).toBeVisible();
  // The order is chosen in the form — none (the internal order of the company) or an open order
  // of a client.
  const field = (label: string) => form.locator("label.field").filter({ has: page.locator(":scope > span", { hasText: label }) });
  const orderField = field(t("trips.order"));
  await expect(orderField.locator("option")).toHaveText([t("trips.no_order"), `№ ${order.number} · Иван Петров`]);
  await expect(field(t("trips.service"))).toHaveCount(0);
  await orderField.locator("select").selectOption({ label: `№ ${order.number} · Иван Петров` });
  // In an order of a client the delivery service and the price are asked.
  await expect(field(t("trips.service")).locator("option")).toHaveText([t("trips.price_by_hand"), /Аэропорт/]);
  await orderField.locator("select").selectOption({ label: t("trips.no_order") });
  await expect(field(t("trips.service"))).toHaveCount(0);
  // Customer's remark of 16.12.2026: the vehicle and the plan stand in the first line, where
  // from and where to — in the second, the order and the driver — in the third.
  const inLine = async (labels: string[]) => {
    const tops = await Promise.all(labels.map(async (label) => Math.round((await field(label).first().boundingBox())!.y)));
    expect(new Set(tops).size, tops.join(",")).toBe(1);
    return tops[0];
  };
  const lines = [
    await inLine([t("trips.vehicle"), t("trips.planned_start"), t("trips.planned_end")]),
    await inLine([t("trips.from_place"), t("trips.to")]),
    await inLine([t("trips.order"), t("trips.driver")]),
  ];
  expect(lines[0]).toBeLessThan(lines[1]);
  expect(lines[1]).toBeLessThan(lines[2]);
  // The end follows the start (customer's remark of 17.12.2026): moved, the start takes the end
  // with it, the trip keeping its length — an hour unless another one was set.
  // A date with its time is one field of ours (customer's decision of 23.12.2026): the day and
  // the time are its two parts, the whole moment may be put into the first one.
  const [startBox, endBox] = [field(t("trips.planned_start")).locator(".date-field.with-time"), field(t("trips.planned_end")).locator(".date-field.with-time")];
  const [startInput, endInput] = [startBox.locator("input").first(), endBox.locator("input").first()];
  const [startWas, endWas] = [(await startBox.getAttribute("data-value")) ?? "", (await endBox.getAttribute("data-value")) ?? ""];
  await startInput.fill("2027-01-20T16:00");
  await expect(startInput).toHaveValue("20.01.2027");
  await expect(startBox.locator("input.time-part")).toHaveValue("16:00");
  await expect(endBox).toHaveAttribute("data-value", "2027-01-20T17:00");
  await endInput.fill("2027-01-20T18:30");
  await startInput.fill("2027-01-21T09:00");
  await expect(endBox).toHaveAttribute("data-value", "2027-01-21T11:30");
  // The time alone is typed in its own part; the day stays.
  await endBox.locator("input.time-part").fill("10:00");
  await expect(endBox).toHaveAttribute("data-value", "2027-01-21T10:00");
  await startInput.fill(startWas);
  await expect(endBox).toHaveAttribute("data-value", endWas);

  // Where from and where to: a location of the company or another address, and beside the
  // choice — the location or the line of the address.
  const [fromRow, toRow] = [form.locator(".trip-point").nth(0), form.locator(".trip-point").nth(1)];
  await field(t("trips.vehicle")).locator("select").selectOption(s.vehicle);
  const fromPlace = fromRow.locator("select");
  const toPlace = toRow.locator("select");
  await expect(fromPlace).toHaveValue(s.location);
  // Two fields of a point (customer's decision of 15.12.2026): a location of the company, and
  // the address — the one of the location or another one typed instead of it.
  await expect(fromPlace.locator("option")).toHaveText(["Пхукет", "Чалонг"]);
  await expect(form.locator(".trip-note")).toHaveCount(0);
  await expect(toPlace.locator("option")).toHaveText(["—", "Пхукет", "Чалонг"]);
  await expect(fromRow.getByRole("textbox")).toBeEnabled();
  await expect(toRow.getByRole("textbox")).toBeDisabled();
  await expect(page.getByRole("button", { name: t("trips.create"), exact: true })).toBeDisabled();
  // Another location has another address too: «B / Other» (customer's decision of 15.12.2026).
  await toPlace.selectOption(chalong);
  await expect(toRow.getByRole("textbox")).toBeEnabled();
  await toPlace.selectOption("");
  // Another location: the vehicle is expected there by the start.
  await fromPlace.selectOption(chalong);
  await expect(form.locator(".trip-note")).toHaveText(t("trips.from_ahead", { now: "Пхукет", place: "Чалонг" }));
  await toPlace.selectOption(s.location);
  await page.getByRole("button", { name: t("trips.create"), exact: true }).click();
  // Created, the window is closed and the list stays, with the trip in it.
  await expect(form).toHaveCount(0);
  await expect(page.locator("table tbody tr")).toContainText(["Чалонг → Пхукет"]);
  // The trip opens in a window over the list too (customer's remark of 14.12.2026).
  await page.locator("table tbody tr").getByRole("link").first().click();
  const card = page.getByRole("dialog");
  await expect(card).toContainText("Чалонг → Пхукет");
  await expect(card).toContainText(t("trips.state_planned"));
  // No documents by a template and no tasks in a trip (customer's decision of 14.12.2026).
  await expect(card).not.toContainText(t("tasks.title"));
  // The expenses and the cancellation are buttons: their fields appear when pressed; one who
  // assigns drivers is offered first in the list and has no «Take» (customer's remarks of
  // 14.12.2026).
  await expect(card.getByRole("button", { name: t("trips.add_expense"), exact: true })).toHaveCount(0);
  await card.getByRole("button", { name: t("common.add"), exact: true }).click();
  await expect(card.getByRole("button", { name: t("trips.add_expense"), exact: true })).toBeVisible();
  // The form ends with a tick and a cross (customer's remark of 16.12.2026).
  await card.locator("form.trip-expense").getByRole("button", { name: t("common.cancel"), exact: true }).click();
  await expect(card.getByRole("button", { name: t("trips.add_expense"), exact: true })).toHaveCount(0);
  // An expense is added and, entered by mistake, cancelled with a reason: it stays in the
  // list, crossed out (customer's decision of 14.12.2026).
  await card.getByRole("button", { name: t("common.add"), exact: true }).click();
  const expense = card.locator("form.trip-expense");
  await expense.locator("select").nth(0).selectOption({ index: 1 });
  await expense.locator("select").nth(1).selectOption({ index: 1 });
  await expense.getByRole("textbox").nth(0).fill("120");
  await expense.getByRole("textbox").nth(1).fill("Мойка");
  await card.getByRole("button", { name: t("trips.add_expense"), exact: true }).click();
  const line = card.locator(".trip-expense-line");
  await expect(line).toContainText("120 THB");
  await expect(line).toContainText("Мойка");
  await line.getByRole("button", { name: t("trips.expense_cancel"), exact: true }).click();
  // While the cancellation is asked about, a new expense is not offered; the tick and the cross
  // stand in the line of the field (customer's remarks of 16.12.2026).
  await expect(card.getByRole("button", { name: t("common.add"), exact: true })).toHaveCount(0);
  const level = async (box: Locator) => {
    const b = (await box.boundingBox())!;
    return b.y + b.height / 2;
  };
  expect(Math.abs((await level(line.getByRole("textbox"))) - (await level(line.getByRole("button", { name: t("common.confirm"), exact: true }))))).toBeLessThan(3);
  await expect(line.getByRole("button", { name: t("common.confirm"), exact: true })).toBeDisabled();
  await line.getByRole("textbox").fill("Ошибка");
  await line.getByRole("button", { name: t("common.confirm"), exact: true }).click();
  await expect(line).toContainText(t("trips.expense_cancelled"));
  await expect(line).toHaveClass(/reversed/);
  await expect(line.getByRole("button")).toHaveCount(0);
  await expect(card.getByRole("button", { name: t("common.add"), exact: true })).toBeVisible();
  await expect(card.getByRole("button", { name: t("trips.take"), exact: true })).toHaveCount(0);
  await expect(card.locator("label.field", { hasText: t("trips.driver") }).locator("option").nth(1)).toHaveText(t("trips.driver_me", { name: "Анна Петрова" }));
  await expect(card.getByRole("button", { name: t("common.confirm"), exact: true })).toHaveCount(0);
  await card.getByRole("button", { name: t("trips.cancel_trip"), exact: true }).click();
  await expect(card.getByRole("button", { name: t("common.confirm"), exact: true })).toBeDisabled();
  await card.locator(".tick-cross").getByRole("button", { name: t("common.cancel"), exact: true }).click();
  await expect(card.getByRole("button", { name: t("common.confirm"), exact: true })).toHaveCount(0);
  // A planned trip is changed in the same window: its route and plan.
  // A small button at the right of the state starts the editing (customer's decision of
  // 16.12.2026): the tab of the trip becomes the tab of the editing, the history stays beside
  // it; cancelled or saved, the trip is back.
  const editButton = card.locator(".tabs-bar").getByRole("button", { name: t("trips.edit_button"), exact: true });
  const tabNames = card.locator(".tabs button");
  await expect(tabNames).toHaveText([t("trips.tab_trip")]);
  await editButton.click();
  await expect(tabNames).toHaveText([t("trips.tab_edit")]);
  await expect(editButton).toHaveCount(0);
  await expect(card.locator(".trip-point")).toHaveCount(2);
  await card.locator("form.trip-form").getByRole("button", { name: t("common.cancel"), exact: true }).click();
  await expect(tabNames).toHaveText([t("trips.tab_trip")]);
  await expect(card.locator(".trip-point")).toHaveCount(0);
  await editButton.click();
  const editTo = card.locator(".trip-point").nth(1);
  await expect(card.locator(".trip-point").nth(0).locator("select")).toHaveValue(chalong);
  await expect(editTo.locator("select")).toHaveValue(s.location);
  await editTo.locator("select").selectOption(chalong);
  await editTo.getByRole("textbox").fill("Раваи");
  await card.getByRole("button", { name: t("common.save"), exact: true }).click();
  await expect(card).toContainText("Чалонг → Чалонг / Раваи");
  // …and back, so that the rest of the scenario goes on with the same trip.
  await expect(tabNames).toHaveText([t("trips.tab_trip")]);
  await editButton.click();
  await editTo.locator("select").selectOption(s.location);

  await card.getByRole("button", { name: t("common.save"), exact: true }).click();
  await expect(card).toContainText("Чалонг → Пхукет");
  await page.keyboard.press("Escape");
  await expect(card).toHaveCount(0);
  await expect(page.locator("table tbody tr")).toHaveCount(1);
  // The state in the list is pressed (customer's remark of 16.12.2026): what may be done with
  // the trip in this state; a line opens the window of the trip at its action. In the window the
  // state stands at the right of the title, in its line.
  const stateOf = (state: string) =>
    page.locator("table tbody tr").getByRole("button", { name: t("rentals.park_state_actions", { state: t(`trips.state_${state}`) }), exact: true });
  await stateOf("planned").click();
  await expect(page.getByRole("menuitem")).toHaveText([t("trips.edit_button"), t("trips.cancel_trip")]);
  await page.getByRole("menuitem", { name: t("trips.cancel_trip"), exact: true }).click();
  await expect(card.getByRole("button", { name: t("common.confirm"), exact: true })).toBeDisabled();
  const head = (await card.getByRole("heading", { level: 2 }).first().boundingBox())!;
  const badge = (await card.locator(".page-head .badge").boundingBox())!;
  expect(badge.x).toBeGreaterThan(head.x + head.width - 1);
  expect(Math.abs(badge.y + badge.height / 2 - (head.y + head.height / 2))).toBeLessThan(6);
  await page.keyboard.press("Escape");
  await stateOf("planned").click();
  await page.getByRole("menuitem", { name: t("trips.edit_button"), exact: true }).click();
  await expect(card.locator(".trip-point")).toHaveCount(2);
  await page.keyboard.press("Escape");
  await expect(card).toHaveCount(0);
  // A link to the trip on another page — here the internal order — opens the same window over
  // that page, and the page is not left (customer's decision of 14.12.2026).
  const first = ((await ok(page, "GET", `/c/${s.cmp}/deliveries`)).deliveries as { order_id: string }[])[0]!;
  await page.goto(`${s.base}/orders/${first.order_id}`);
  await page.getByRole("main").getByRole("link", { name: t("orders.line_delivery"), exact: true }).first().click();
  await expect(card).toContainText("Чалонг → Пхукет");
  expect(page.url()).toContain(`/orders/${first.order_id}`);
  await page.keyboard.press("Escape");
  await expect(card).toHaveCount(0);

  // There and back (customer's decision of 14.12.2026): an errand from the location and back to
  // it in one trip; where — a line that may stay empty.
  await page.goto(`${s.base}/rentals?tab=trips&new=1`);
  await field(t("trips.vehicle")).locator("select").selectOption(s.vehicle);
  // From the location and to the same location, both at its address — there and back.
  await expect(form.getByText(t("trips.round_note"), { exact: true })).toHaveCount(0);
  await toPlace.selectOption(s.location);
  await expect(form.getByText(t("trips.round_note"), { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: t("trips.create"), exact: true })).toBeEnabled();
  // Another address of the same location is not a return.
  await toRow.getByRole("textbox").fill("Раваи");
  await expect(form.getByText(t("trips.round_note"), { exact: true })).toHaveCount(0);
  await toRow.getByRole("textbox").fill("");
  await expect(form.getByText(t("trips.round_note"), { exact: true })).toBeVisible();
  await field(t("trips.round_where")).getByRole("textbox").fill("На склад");
  await page.getByRole("button", { name: t("trips.create"), exact: true }).click();
  await expect(form).toHaveCount(0);
  await expect(page.locator("table tbody tr").first()).toContainText(`Пхукет → ${t("trips.route_round")} (На склад)`);
  const round = ((await ok(page, "GET", `/c/${s.cmp}/deliveries`)).deliveries as { id: string; version: number; round_trip: boolean }[]).find((d) => d.round_trip)!;
  await ok(page, "POST", `/c/${s.cmp}/deliveries/${round.id}/cancel`, { expected_version: round.version, reason: "проверка" });
  // The vehicle is still in «Пхукет»: the trip does not start until it is bound to «Чалонг».
  const made = ((await ok(page, "GET", `/c/${s.cmp}/deliveries`)).deliveries as { id: string; version: number; is_internal: boolean; state: string }[]).find((d) => d.state === "planned")!;
  expect(made.is_internal).toBe(true);
  const me = ((await ok(page, "GET", `/c/${s.cmp}/deliveries/drivers`)).drivers as { id: string }[])[0]!.id;
  const assigned = (await ok(page, "POST", `/c/${s.cmp}/deliveries/${made.id}/assign`, { expected_version: made.version, driver_id: me }))
    .delivery as { version: number };
  await page.goto(`${s.base}/trips/${made.id}`);
  await page.getByRole("button", { name: t("trips.start_button"), exact: true }).click();
  await expect(page.getByRole("alert")).toHaveText(t("errors.vehicle_location_mismatch"));
  expect(assigned.version).toBeGreaterThan(made.version);

  // A driver who may not look at every trip (customer's decision of 14.12.2026, on trial): one
  // list without tabs — the own trips and the ones without a driver; the trips of the others
  // are not shown.
  await ok(page, "POST", `/c/${s.cmp}/deliveries`, {
    vehicle_card_id: s.vehicle,
    to: { kind: "other", address: "Ката" },
    planned_start: bangkokIso(2, "10:00"),
    planned_end: bangkokIso(2, "12:00"),
  });
  const own = await browser.newContext({ baseURL, locale: "ru-RU", timezoneId: "Asia/Bangkok", ignoreHTTPSErrors: true });
  const staff = await own.newPage();
  await registerUser(staff, uniqueEmail("driver"), "Олег", "Смирнов");
  const him = (await ok(staff, "GET", "/me")).user as { public_id: string };
  const invitation = (
    await ok(page, "POST", `/c/${s.cmp}/employees/invitations`, {
      target: him.public_id,
      position_name: "Водитель",
      rights: [
        { type: "set", set: "driver" },
        { type: "grant", permission: "delivery.take" },
      ],
    })
  ).invitation as { id: string };
  await ok(staff, "POST", `/invitations/${invitation.id}/accept`);
  await staff.goto(`${s.base}/rentals?tab=trips`);
  const rows = staff.locator("table tbody tr");
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText(t("trips.no_driver"));
  await expect(rows.first()).toContainText("Ката");
  await expect(staff.getByRole("group", { name: t("trips.kinds"), exact: true })).toHaveCount(0);
  // Taken, the trip stays in the list as the driver's own.
  await rows.first().getByRole("link").click();
  await staff.getByRole("dialog").getByRole("button", { name: t("trips.take"), exact: true }).click();
  await staff.keyboard.press("Escape");
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText("Смирнов");
  await own.close();
});
