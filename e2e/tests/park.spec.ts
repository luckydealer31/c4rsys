import { expect, test, type Locator, type Page } from "@playwright/test";

import { bangkok, bangkokIso, createCompany, ok, registerUser, uniqueEmail, waitForServer, type Company } from "../lib/api";
import { t } from "../lib/i18n";
import { issueRental, startIssueInspection } from "../lib/mobile";
import { ownershipScenario } from "../lib/ownership";

// Customer's decisions of 17.11.2026. The park of the rental: the own and the managed vehicles,
// filtered by the occupancy, with what restricts a vehicle and with a booking and a rental begun
// from the row. The card of a vehicle shows the main angles of its last inspection — one large,
// the rest small under it — and the picture of the body type while there are no photos.

async function vehicle(page: Page, s: Company, name: string, body: string, plate = ""): Promise<{ id: string; version: number }> {
  const made = (
    await ok(page, "POST", `/c/${s.cmp}/vehicles`, {
      name,
      location_id: s.location,
      odometer_unit: "km",
      vehicle_type: "passenger_car",
      body_type: body,
      ...(plate ? { plate, plate_country: "TH" } : {}),
    })
  ).vehicle as { id: string; version: number };
  await ok(page, "PUT", `/c/${s.cmp}/tariffs/${s.tariff}/vehicles/${made.id}`, {
    rates: [{ from: 1, rate: "1000" }],
    mileage: { mode: "unlimited" },
    deposit: { required: false },
  });
  return made;
}

/** A picture drawn in the page: a photo of an angle that is told from the others. */
async function picture(page: Page, text: string, color: string): Promise<Buffer> {
  const data = await page.evaluate(
    ({ text, color }) => {
      const canvas = document.createElement("canvas");
      canvas.width = 800;
      canvas.height = 600;
      const c = canvas.getContext("2d")!;
      c.fillStyle = color;
      c.fillRect(0, 0, 800, 600);
      c.fillStyle = "#fff";
      c.font = "bold 64px sans-serif";
      c.textAlign = "center";
      c.fillText(text, 400, 320);
      return canvas.toDataURL("image/png").split(",")[1];
    },
    { text, color },
  );
  return Buffer.from(data, "base64");
}

test("the park is filtered by the occupancy and begins a booking; the card shows the photos", async ({ page }) => {
  await waitForServer(page);
  const email = uniqueEmail("park");
  await registerUser(page, email, "Анна", "Петрова");
  const s = await createCompany(page);
  const honda = await vehicle(page, s, "Honda Civic", "hatchback", "AA 1111");
  const closed = await vehicle(page, s, "Mazda 3", "sedan", "BB 2222");
  // The third vehicle is not admitted to the rental.
  await ok(page, "PATCH", `/c/${s.cmp}/vehicles/${closed.id}`, { contexts: [], expected_version: closed.version });
  // The first one is in a rental, the second one is booked.
  const rental = await issueRental(page, s);
  await ok(page, "POST", `/c/${s.cmp}/bookings`, {
    vehicle_card_id: honda.id,
    tariff_id: s.tariff,
    client_id: s.client,
    issue_location_id: s.location,
    planned_start: bangkokIso(2, "10:00"),
    planned_end: bangkokIso(3, "10:00"),
  });

  // The order of the tabs of the rental; the trips need their module.
  await page.goto(`${s.base}/rentals?tab=park`);
  await expect(page.getByRole("tab", { name: t("rentals.tab_park"), exact: true })).toBeVisible();
  const tabs = (await page.getByRole("tab").allTextContents()).filter((name) => name !== t("rentals.tab_trips"));
  expect(tabs).toEqual(
    ["rentals", "schedule", "services", "park", "catalog"].map((key) => t(`rentals.tab_${key}`)),
  );

  const rows = page.locator("table tbody tr");
  await expect(rows).toHaveCount(3);
  // The park of the rental and the park of the garage look alike (customer's decisions of
  // 06–07.12.2026): the kinds of vehicles — «own», «managed» — glued into one control; one list
  // across the width with the location as a column; the headings open the choice of their
  // columns, the two arrows beside them order the list.
  const boxOf = async (locator: ReturnType<typeof page.locator>) => (await locator.boundingBox())!;
  const heads = [t("vehicles.name"), t("vehicles.model_column"), t("vehicles.plate_column")];
  // The dot, the picture and the name are three columns (customer's remark of 12.12.2026): no
  // word stands over the dots, «Body» — over the pictures.
  const bodyWord = t("vehicles.body_column");
  const headOf = (label: string) => page.locator("thead").getByRole("button", { name: label, exact: true });
  const lineOf = (label: string) => page.getByRole("searchbox", { name: t("vehicles.search_by", { column: label }), exact: true });
  const parkBar = page.getByTestId("park-bar");
  // The park is not divided into the own and the managed vehicles (customer's decision of
  // 11.12.2026): the owner must not weigh on what is given out.
  await expect(parkBar.getByRole("button", { name: t("vehicles.tab_own"), exact: true })).toHaveCount(0);
  await expect(parkBar.getByRole("button", { name: t("vehicles.tab_managed"), exact: true })).toHaveCount(0);
  // The search of the section stands in the line of its tabs and narrows the park too
  // (customer's decision of 12.12.2026): by what a row shows.
  const parkSearch = page.locator(".tabs-bar").first().getByRole("searchbox", { name: t("search.section_placeholder"), exact: true });
  const parkRows = page.locator("table tbody tr");
  const parkCount = await parkRows.count();
  const parkFirst = (await parkRows.first().locator(".name-cell a").first().innerText()).trim();
  await parkSearch.fill("нет такого");
  await parkSearch.press("Enter");
  await expect(parkRows).toHaveCount(0);
  await parkSearch.fill(parkFirst);
  await parkSearch.press("Enter");
  await expect(parkRows.first()).toContainText(parkFirst);
  await parkSearch.fill("");
  await expect(parkRows).toHaveCount(parkCount);
  // The filter is tabs under the tabs: all and the free ones; those in a rental have no tab of
  // their own (customer's decision of 11.12.2026). A vehicle is not created from the park.
  const occupancy = parkBar.getByRole("group", { name: t("vehicles.occupancy") });
  // How many vehicles a tab holds stands beside its name (customer's remark of 11.12.2026).
  await expect(occupancy.getByRole("button")).toHaveText([`${t("rentals.park_all")} (3)`, `${t("rentals.park_free")} (2)`]);
  await expect(occupancy).toHaveClass(/tabs/);
  const [barBox, occupancyBox] = [await boxOf(parkBar), await boxOf(occupancy)];
  expect(occupancyBox.x - barBox.x).toBeLessThan(4);
  await expect(page.locator(".side-actions")).toHaveCount(0);
  await expect(page.getByRole("link", { name: t("vehicles.create_button") })).toHaveCount(0);
  expect((await boxOf(page.locator("table").first())).width).toBeGreaterThan(barBox.width * 0.9);
  // One table with no column of the occupancy (customer's decision of 07.12.2026): the state is
  // a dot at the start of the row, and what is done with a vehicle opens from it.
  await expect(page.locator("table")).toHaveCount(1);
  const parkHeads = ["", bodyWord, heads[0], heads[1], heads[2], t("vehicles.odometer"), t("tags.title"), t("vehicles.location")];
  await expect(page.locator("table thead th:visible")).toHaveText(parkHeads);
  // The managed ones carry no mark in the park either (customer's remark of 07.12.2026).
  await expect(page.locator("table tbody .badge", { hasText: t("vehicles.relation_managed") })).toHaveCount(0);
  // The heading of the name stands over the name, not over the picture: its word begins where
  // the names begin, the arrow follows it (customer's remark of 19.12.2026, instead of the arrow
  // first); over the dot and over the picture stand their names (customer's remark of 11.12.2026).
  const nameAt = await boxOf(rows.first().getByRole("link").first());
  const arrowAt = await boxOf(page.locator("thead").getByRole("button", { name: t("vehicles.sort_by", { column: heads[0] }), exact: true }));
  const wordAt = await boxOf(headOf(heads[0]));
  expect(Math.abs(wordAt.x - nameAt.x)).toBeLessThan(4);
  expect(arrowAt.x).toBeGreaterThan(wordAt.x + 8);
  // Each stands over the middle of its own (customer's remark of 11.12.2026).
  const midOf = async (target: Locator) => {
    const box = await boxOf(target);
    return box.x + box.width / 2;
  };
  // No word over the dots; the dot is small and flat — one colour, no light on it — and stands
  // at the very left edge of the table, with no room before it (customer's remark of 12.12.2026).
  await expect(page.locator("thead").getByText(t("vehicles.status_column"), { exact: true })).toHaveCount(0);
  const firstDot = rows.first().locator(".state-dot");
  const firstDotAt = await boxOf(firstDot);
  expect(firstDotAt.x - (await boxOf(page.locator("table").first())).x).toBeLessThan(2);
  expect(firstDotAt.width).toBeLessThanOrEqual(12);
  await expect(firstDot).toHaveCSS("background-image", "none");
  const bodyHead = page.locator("thead .head-body").getByRole("button", { name: t("vehicles.body_column"), exact: true });
  expect(Math.abs((await midOf(bodyHead)) - (await midOf(rows.first().locator(".vehicle-type-icon"))))).toBeLessThan(3);
  // The heading over the pictures, pressed, offers the types of the body: one ticked leaves its vehicles.
  await bodyHead.click();
  const bodyPick = page.locator("thead .head-body .head-pop");
  await expect(bodyPick.getByRole("button", { name: t("vehicles.filter_reset"), exact: true })).toHaveAttribute("aria-pressed", "true");
  const shownBefore = await rows.count();
  await bodyPick.getByRole("checkbox").first().check();
  expect(await rows.count()).toBeLessThanOrEqual(shownBefore);
  await bodyPick.getByRole("button", { name: t("vehicles.filter_reset"), exact: true }).click();
  await expect(rows).toHaveCount(shownBefore);
  await bodyHead.click();
  await expect(bodyPick).toHaveCount(0);
  // The columns of the park (customer's remark of 12.12.2026): the picture is put off as any
  // column; the name is never hidden, yet it is moved as the vehicle of a rental is; the dot is
  // not offered and stays first. The dot and the picture are not made wider: the line after
  // them is not a line to drag while nothing stands before it whose width may change.
  await expect(page.locator("thead th.dot-head")).toHaveClass(/cols-dead-after/);
  await expect(page.locator("thead th.body-head")).toHaveClass(/cols-dead-after/);
  await expect(page.locator("thead th.name-head")).not.toHaveClass(/cols-dead-after/);
  const parkKept = () => page.waitForResponse((r) => r.url().endsWith("/me") && r.request().method() === "PATCH" && r.ok());
  // The width: the line after the name is dragged — the name gains what the model gives; the
  // dot and the picture stay as wide as they are.
  const headWidth = async (selector: string) => (await boxOf(page.locator(`thead th${selector}`))).width;
  const nameBox = await boxOf(page.locator("thead th.name-head"));
  const [dotWas, bodyWas, modelWas] = [await headWidth(".dot-head"), await headWidth(".body-head"), await headWidth('[data-col="model"]')];
  let parkSaved = parkKept();
  await page.mouse.move(nameBox.x + nameBox.width - 3, nameBox.y + nameBox.height / 2);
  await page.mouse.down();
  await page.mouse.move(nameBox.x + nameBox.width + 27, nameBox.y + nameBox.height / 2, { steps: 4 });
  await page.mouse.up();
  await parkSaved;
  expect(Math.abs((await headWidth(".name-head")) - nameBox.width - 30)).toBeLessThan(3);
  expect(Math.abs((await headWidth('[data-col="model"]')) - modelWas + 30)).toBeLessThan(3);
  expect(Math.abs((await headWidth(".dot-head")) - dotWas)).toBeLessThan(1.5);
  expect(Math.abs((await headWidth(".body-head")) - bodyWas)).toBeLessThan(1.5);
  const parkColumns = page.getByRole("button", { name: t("columns.title"), exact: true });
  await parkColumns.click();
  const parkMenu = page.getByRole("group", { name: t("columns.title") });
  await expect(parkMenu.locator("label").nth(0)).toHaveText(bodyWord);
  await expect(parkMenu.locator("label").nth(1)).toHaveText(heads[0]);
  await expect(parkMenu.getByLabel(heads[0], { exact: true })).toBeDisabled();
  // The widths its user has set are shares of the room the table has, not pixels (customer's
  // remark of 12.12.2026: the location went out of the screen). Whatever is put on or off
  // afterwards and however wide the window is, the table is as wide as its card, its last
  // column ends inside it, and the dot and the picture keep their width.
  // Asked again for a moment: the widths are counted anew at the next drawing of the page.
  const fits = () =>
    expect(async () => {
      const [tableAt, cardAt, lastAt] = [
        await boxOf(page.locator("table").first()),
        await boxOf(page.locator(".table-scroll").first()),
        await boxOf(page.locator("thead th:visible").last()),
      ];
      expect(Math.abs(tableAt.width - cardAt.width)).toBeLessThan(2);
      expect(lastAt.x + lastAt.width).toBeLessThan(cardAt.x + cardAt.width + 2);
      expect(Math.abs((await headWidth(".dot-head")) - dotWas)).toBeLessThan(1.5);
      expect(Math.abs((await headWidth(".body-head")) - bodyWas)).toBeLessThan(1.5);
    }).toPass({ timeout: 5000 });
  await fits();
  // A column put on after the widths were set.
  parkSaved = parkKept();
  await parkMenu.getByLabel(t("ownership.owner"), { exact: true }).check();
  await parkSaved;
  await expect(page.locator("table thead th:visible")).toHaveCount(9);
  await fits();
  // A column put off.
  parkSaved = parkKept();
  await parkMenu.getByLabel(heads[2], { exact: true }).uncheck();
  await parkSaved;
  await expect(page.locator("table thead th:visible")).toHaveCount(8);
  await fits();
  // A narrower window.
  await page.setViewportSize({ width: 1000, height: 720 });
  await fits();
  // A phone draws the list its own way: the widths of a wide screen are not laid on it.
  await page.setViewportSize({ width: 600, height: 720 });
  await expect(page.locator("table .cols-sized")).toHaveCount(0);
  await page.setViewportSize({ width: 1280, height: 720 });
  await fits();
  parkSaved = parkKept();
  await parkMenu.getByLabel(t("ownership.owner"), { exact: true }).uncheck();
  await parkSaved;
  parkSaved = parkKept();
  await parkMenu.getByLabel(heads[2], { exact: true }).check();
  await parkSaved;
  await expect(page.locator("table thead th:visible")).toHaveText(parkHeads);
  await fits();
  parkSaved = parkKept();
  await parkMenu.getByLabel(bodyWord, { exact: true }).uncheck();
  await parkSaved;
  await expect(rows.first().locator(".vehicle-type-icon")).toBeHidden();
  await expect(page.locator("table thead th:visible")).toHaveText(parkHeads.filter((one) => one !== bodyWord));
  parkSaved = parkKept();
  await parkMenu.getByRole("button", { name: t("columns.move", { column: heads[0] }), exact: true }).focus();
  await page.keyboard.press("ArrowDown");
  await parkSaved;
  await expect(page.locator("table thead th:visible")).toHaveText(["", heads[1], heads[0], ...parkHeads.slice(4)]);
  // The cells follow their headings: the dot first, the name after the model.
  await expect(rows.first().locator("td:visible").nth(0).locator(".state-dot")).toHaveCount(1);
  await expect(rows.first().locator("td:visible").nth(2)).toHaveClass(/name-cell/);
  await page.reload();
  await expect(rows).toHaveCount(3);
  await expect(page.locator("table thead th:visible")).toHaveText(["", heads[1], heads[0], ...parkHeads.slice(4)]);
  await parkColumns.click();
  parkSaved = parkKept();
  await parkMenu.getByRole("button", { name: t("vehicles.filter_reset"), exact: true }).click();
  await parkSaved;
  await page.keyboard.press("Escape");
  await expect(page.locator("table thead th:visible")).toHaveText(parkHeads);
  // An empty value is an empty cell, without a dash (customer's remark of 19.12.2026).
  await expect(page.locator("table tbody")).not.toContainText("—");
  // The headings stand in one line.
  const headTops = await page.locator("thead th:visible").evaluateAll((els) => els.map((el) => Math.round(el.getBoundingClientRect().height)));
  expect(new Set(headTops).size).toBe(1);
  // The table fits the page: the buttons of a row are not cut.
  const cut = await page.locator(".table-scroll").first().evaluate((el) => el.scrollWidth - el.clientWidth);
  expect(cut).toBeLessThanOrEqual(1);
  await page.goto(`${s.base}/vehicles`);
  // The garage is one list across the width (customer's decisions of 07.12.2026): in the line
  // of «Park | Client» — the kinds of the fleet after the tabs, and at the right end the
  // new vehicle. The archive is a third tab beside «Park | Client», not a switch (customer's
  // decision of 07.12.2026).
  const fleetPair = page.getByTestId("garage-bar");
  await expect(fleetPair).toHaveAttribute("aria-label", t("rentals.park_shown"));
  await expect(fleetPair.getByRole("button")).toHaveText([t("vehicles.tab_own"), t("vehicles.tab_managed")]);
  const garageSide = page.getByTestId("garage-side");
  const archiveTab = page.getByRole("tab", { name: t("vehicles.archive_switch"), exact: true });
  await expect(page.getByRole("switch")).toHaveCount(0);
  // Every section searches itself (customer's decision of 13.12.2026): the garage has the
  // search of the section in the line of the tabs of «Company» and nothing else to search by
  // on the page; the header has no search of the whole company.
  await expect(page.locator(".page").getByRole("searchbox")).toHaveCount(1);
  const garageSearch = page.locator(".tabs-bar").first().getByRole("searchbox", { name: t("search.section_placeholder"), exact: true });
  await expect(garageSearch).toBeVisible();
  await expect(page.locator(".topbar-search")).toHaveCount(0);
  // Counted when the list has been read: before that there are no rows to count.
  await expect(page.locator("table tbody tr").first()).toBeVisible();
  const garageRowsAll = await page.locator("table tbody tr").count();
  await garageSearch.fill("нет такого т/с");
  await garageSearch.press("Enter");
  await expect(page.locator("table tbody tr")).toHaveCount(0);
  await garageSearch.fill("");
  await expect(page.locator("table tbody tr")).toHaveCount(garageRowsAll);
  // The name of a vehicle opens its card in a window over the garage, with its tabs; the sign
  // in the corner leads to the page of the card (customer's remark of 02.01.2027).
  {
    const garage = page.url();
    const name = page.locator("table tbody tr").first().getByRole("link").first();
    const called = (await name.textContent()) ?? "";
    await name.click();
    const card = page.getByRole("dialog").getByTestId("vehicle-window");
    await expect(card.getByRole("heading", { name: called, exact: true })).toBeVisible();
    expect(page.url()).toBe(garage);
    await expect(card.getByRole("button", { name: t("common.back"), exact: true })).toHaveCount(0);
    await expect(card.getByRole("button", { name: t("nav.garage"), exact: true })).toHaveCount(0);
    // A tab of the card is opened inside the window: the address stays that of the garage.
    await card.getByRole("tab", { name: t("vehicles.card_history"), exact: true }).click();
    await expect(card.getByRole("tab", { name: t("vehicles.card_history"), exact: true })).toHaveAttribute("aria-selected", "true");
    expect(page.url()).toBe(garage);
    await card.getByRole("tab", { name: t("vehicles.card_main"), exact: true }).click();
    // The window is named by the vehicle: the sign of its page stands right after the name;
    // whose the vehicle is stands at the right end of the tabs, and the button of their order
    // stays at the first line of the tabs even when they take two.
    {
      const at = async (of: import("@playwright/test").Locator) => (await of.boundingBox())!;
      const [title, sign, first, order, whose] = [
        await at(card.getByRole("heading", { name: called, exact: true })),
        await at(card.getByRole("link", { name: t("cards.open_page"), exact: true })),
        await at(card.getByRole("tab").first()),
        await at(card.getByRole("button", { name: t("common.tabs_order"), exact: true })),
        await at(card.getByTestId("vehicle-relation")),
      ];
      // The name, whose it is (grey), the sign of the page — in one line, in this order.
      expect(whose.x).toBeGreaterThan(title.x + title.width - 1);
      expect(sign.x).toBeGreaterThan(whose.x + whose.width - 1);
      expect(sign.x - (whose.x + whose.width)).toBeLessThan(24);
      for (const box of [whose, sign]) expect(Math.abs(box.y + box.height / 2 - (title.y + title.height / 2))).toBeLessThan(10);
      expect(Math.abs(order.y + order.height / 2 - (first.y + first.height / 2))).toBeLessThan(10);
      await expect(card.locator(".status-pill")).toHaveCount(0);
    }
    await page.getByRole("dialog").getByRole("link", { name: t("cards.open_page"), exact: true }).click();
    // The page opens at the tab the window showed.
    await expect(page).toHaveURL(/\/vehicles\/[0-9a-f-]{36}\?tab=main$/);
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(page.getByRole("heading", { name: called, exact: true })).toBeVisible();
    await page.goto(garage);
    await expect(page.locator("table tbody tr").first()).toBeVisible();
  }
  await expect(page.locator(".row-menu-button")).toHaveCount(0);
  await expect(page.locator(".side-actions")).toHaveCount(0);
  const [tabAt, pairAt, newAt, archiveAt, tableAt, pageAt] = [
    await boxOf(page.getByRole("tab", { name: t("vehicles.tab_client"), exact: true })),
    await boxOf(fleetPair),
    await boxOf(garageSide.getByRole("link", { name: t("vehicles.create_button") })),
    await boxOf(archiveTab),
    await boxOf(page.locator("table").first()),
    await boxOf(page.locator(".page")),
  ];
  const middle = (at: { y: number; height: number }) => at.y + at.height / 2;
  expect(Math.abs(middle(pairAt) - middle(tabAt))).toBeLessThan(14);
  expect(Math.abs(middle(newAt) - middle(tabAt))).toBeLessThan(14);
  expect(archiveAt.x).toBeGreaterThan(tabAt.x + tabAt.width - 1);
  expect(pairAt.x).toBeGreaterThan(archiveAt.x + archiveAt.width - 1);
  expect(pairAt.x + pairAt.width).toBeLessThan(newAt.x + 1);
  expect(tableAt.width).toBeGreaterThan(pageAt.width * 0.85);
  // The location is a column: one table, not a card for every location.
  // The columns stand as the customer named them (07.12.2026): the location after the odometer.
  // The tags are a column, after the odometer and before the location (07.12.2026).
  const garageHeads = [bodyWord, heads[0], heads[1], heads[2], t("vehicles.odometer"), t("tags.title"), t("vehicles.location")];
  await expect(page.locator("table")).toHaveCount(1);
  // The garage is a list of the vehicles: it has neither the occupancy nor a menu of a row
  // (customer's decision of 07.12.2026).
  await expect(page.locator("table thead th:visible")).toHaveText(garageHeads);
  await expect(page.locator("table tbody").getByRole("button")).toHaveCount(0);
  await expect(page.locator(".state-dot")).toHaveCount(0);
  // The arrow of the order stands after the name of the column (customer's remark of 19.12.2026,
  // as the arrow of a number) — of the name only: the list is not ordered by the other columns
  // (customer's decision of 08.12.2026).
  const nameHead = page.locator("thead th.name-head");
  expect((await boxOf(nameHead.locator(".head-sort"))).x).toBeGreaterThan((await boxOf(nameHead.locator(".head-search").last())).x);
  await expect(page.locator("thead .head-sort")).toHaveCount(1);
  const garageRow = (name: string) => rows.filter({ hasText: name });
  // A heading, pressed, opens what its column is narrowed by.
  const head = (label: string) => page.locator("thead").getByRole("button", { name: label, exact: true });
  const pop = page.locator(".head-pop");
  const names = () => rows.locator("td.name-cell a").allTextContents();
  // Beside a heading stands the arrow that orders the list by its column — one, up or down,
  // the same in every list (customer's decision of 11.12.2026): pressed once — one way, pressed
  // again — the other way.
  const sort = page.locator("thead").getByRole("button", { name: t("vehicles.sort_by", { column: heads[0] }), exact: true });
  await expect(sort.locator("svg.sort-arrow")).toHaveAttribute("data-direction", "none");
  await sort.click();
  await expect(page.locator("thead th.name-head")).toHaveAttribute("aria-sort", "ascending");
  await expect(sort.locator("svg.sort-arrow")).toHaveAttribute("data-direction", "up");
  expect(await names()).toEqual(["Honda Civic", "Mazda 3", "Toyota Yaris"]);
  await sort.click();
  await expect(page.locator("thead th.name-head")).toHaveAttribute("aria-sort", "descending");
  await expect(sort.locator("svg.sort-arrow")).toHaveAttribute("data-direction", "down");
  expect(await names()).toEqual(["Toyota Yaris", "Mazda 3", "Honda Civic"]);
  // The name and the plate are narrowed by a line.
  await head(heads[0]).click();
  await pop.getByRole("searchbox", { name: t("vehicles.search_by", { column: heads[0] }), exact: true }).fill("mazda");
  await expect(rows).toHaveCount(1);
  await pop.getByRole("searchbox").fill("");
  await page.keyboard.press("Escape");
  await expect(rows).toHaveCount(3);
  // The make with the model and the location — by ticks, one or several, of what the list has.
  await head(t("vehicles.location")).click();
  await expect(pop.getByRole("checkbox")).toHaveCount(1);
  await pop.getByRole("checkbox").check();
  await expect(rows).toHaveCount(3);
  await pop.getByRole("button", { name: t("vehicles.filter_reset"), exact: true }).click();
  await expect(pop.getByRole("checkbox")).not.toBeChecked();
  await page.keyboard.press("Escape");
  await head(heads[1]).click();
  const ticks = await pop.getByRole("checkbox").count();
  expect(ticks).toBeGreaterThan(0);
  await pop.getByRole("checkbox").first().check();
  await expect(rows).not.toHaveCount(0);
  const showAll = pop.getByRole("button", { name: t("vehicles.filter_reset"), exact: true });
  await showAll.click();
  await page.keyboard.press("Escape");
  await expect(rows).toHaveCount(3);
  // «Show all» stands in every choice, marked while the column is not narrowed; what the list
  // is narrowed by stays when the page is left and opened again, until it is reset
  // (customer's decisions of 08.12.2026).
  await head(heads[2]).click();
  await expect(showAll).toHaveAttribute("aria-pressed", "true");
  // The look is sent to the profile a moment after it is put.
  const lookKept = () => page.waitForResponse((answer) => answer.url().endsWith("/api/me") && answer.request().method() === "PATCH");
  let sent = lookKept();
  await pop.getByRole("searchbox").fill("нет такого");
  await expect(showAll).toHaveAttribute("aria-pressed", "false");
  await expect(rows).toHaveCount(0);
  await page.keyboard.press("Escape");
  await sent;
  await page.goto(`${s.base}/contacts`);
  await page.goto(`${s.base}/vehicles`);
  await expect(page.locator("table thead th:visible")).toHaveText(garageHeads);
  await expect(rows).toHaveCount(0);
  await head(heads[2]).click();
  await expect(pop.getByRole("searchbox")).toHaveValue("нет такого");
  await showAll.click();
  await expect(pop.getByRole("searchbox")).toHaveValue("");
  await expect(rows).toHaveCount(3);
  // The plates of the list are offered to tick, one or several; the line narrows what is
  // offered (customer's decision of 08.12.2026).
  await expect(pop.getByRole("checkbox")).toHaveCount(2);
  await pop.getByRole("searchbox").fill("bb");
  await expect(pop.getByRole("checkbox")).toHaveCount(1);
  await expect(rows).toHaveCount(1);
  await pop.getByRole("checkbox", { name: "BB 2222", exact: true }).check();
  await pop.getByRole("searchbox").fill("");
  await pop.getByRole("checkbox", { name: "AA 1111", exact: true }).check();
  await expect(rows).toHaveCount(2);
  await expect(rows).not.toContainText(["Toyota Yaris"]);
  await page.keyboard.press("Escape");
  // The choices of the columns are kept for the user and do not replace one another: the
  // ticked plates stay after the list is opened again, and the kinds of vehicles too.
  sent = lookKept();
  await page.getByTestId("garage-bar").getByRole("button", { name: t("vehicles.tab_managed"), exact: true }).click();
  await sent;
  await page.goto(`${s.base}/contacts`);
  await page.goto(`${s.base}/vehicles`);
  await expect(rows).toHaveCount(2);
  await expect(page.getByTestId("garage-bar").getByRole("button", { name: t("vehicles.tab_managed"), exact: true })).toHaveAttribute("aria-pressed", "false");
  await page.getByTestId("garage-bar").getByRole("button", { name: t("vehicles.tab_managed"), exact: true }).click();
  await head(heads[2]).click();
  await expect(pop.getByRole("checkbox", { name: "AA 1111", exact: true })).toBeChecked();
  await showAll.click();
  await page.keyboard.press("Escape");
  await expect(rows).toHaveCount(3);
  await expect(page.locator(".page").getByRole("searchbox")).toHaveCount(1);
  await page.goto(`${s.base}/rentals?tab=park`);
  await expect(rows).toHaveCount(3);
  const row = (name: string) => rows.filter({ hasText: name });
  // The state is a round dot at the start of the row (customer's decision of 07.12.2026): green
  // — free, red — in a rental, orange — in the service, grey — restricted; its words are under
  // the pointer.
  const dot = (name: string) => row(name).locator(".state-dot");
  await expect(dot("Toyota Yaris")).toHaveClass(/rented/);
  await expect(dot("Toyota Yaris")).toHaveAttribute("data-tip", t("rentals.park_rented"));
  // The hint is drawn over the picture of the vehicle, not under it (customer's remark of
  // 08.12.2026): under the pointer the dot is lifted over what stands after it.
  await dot("Honda Civic").hover();
  const over = await dot("Honda Civic").evaluate((el) => getComputedStyle(el).zIndex);
  expect(over).toBe("40");
  await page.mouse.move(0, 0);
  // The dot stands before the picture and the name, and is round.
  const dotAt = await boxOf(dot("Toyota Yaris"));
  expect(dotAt.x).toBeLessThan((await boxOf(row("Toyota Yaris").getByRole("link", { name: "Toyota Yaris", exact: true }))).x);
  expect(Math.abs(dotAt.width - dotAt.height)).toBeLessThan(1);
  // A booking of a later day does not occupy a vehicle: it is free, and the booking is a line
  // under its name.
  await expect(dot("Honda Civic")).toHaveClass(/free/);
  await expect(row("Honda Civic").locator("td.name-cell").getByRole("link", { name: /№/ })).toBeVisible();
  // A restricted vehicle is greyed, its dot is grey and the reason is under the pointer.
  await expect(dot("Mazda 3")).toHaveClass(/limited/);
  await expect(dot("Mazda 3")).toHaveAttribute("data-tip", new RegExp(`^${t("rentals.park_limited")}: ${t("rentals.park_not_admitted")}`));
  await expect(row("Mazda 3")).toHaveClass(/limited/);
  const [rent, book, limit] = [t("rentals.park_menu_rental"), t("rentals.park_menu_booking"), t("rentals.park_menu_restriction")];
  // A restricted vehicle is neither booked nor issued: its menu holds the service and the
  // restriction.
  await dot("Mazda 3").click();
  await expect(page.getByRole("menu").getByRole("menuitem")).toHaveText([t("nav.service"), limit]);
  await page.keyboard.press("Escape");
  // The dot is pressed, and what is done with the vehicle opens under it. A vehicle in a
  // rental is booked for later, not issued.
  const menu = page.getByRole("menu");
  await dot("Toyota Yaris").click();
  await expect(menu.getByRole("menuitem")).toHaveText([book, t("nav.service"), limit]);
  // The menu of the last row is seen whole, not cut by its table.
  await expect(menu.getByRole("menuitem").last()).toBeInViewport({ ratio: 1 });
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
  await dot("Honda Civic").click();
  await expect(menu.getByRole("menuitem")).toHaveText([rent, book, t("nav.service"), limit]);
  // The menu is as wide as its lines, not of a set width (customer's remark of 08.12.2026).
  expect((await menu.boundingBox())!.width).toBeLessThan(180);
  // The restriction opens in a window over the park.
  await menu.getByRole("menuitem", { name: limit, exact: true }).click();
  await expect(page.getByRole("dialog").getByRole("button", { name: t("vehicles.restriction_set"), exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  // A service is begun from the dot too.
  await dot("Honda Civic").click();
  await menu.getByRole("menuitem", { name: t("nav.service"), exact: true }).click();
  // In a window over the park, as the profile is set to by itself (customer's decision of 25.12.2026).
  const begun = page.getByRole("dialog", { name: t("service.new_operation") });
  await expect(begun.getByRole("combobox", { name: t("service.vehicle"), exact: true })).toHaveValue(honda.id);
  await page.keyboard.press("Escape");
  await expect(begun).toHaveCount(0);
  await expect(rows).toHaveCount(3);

  const filter = (key: string) => page.getByTestId("park-bar").getByRole("button", { name: new RegExp(`^${t(`rentals.park_${key}`)}( \\(\\d+\\))?$`) });
  // Those in a rental have no tab of their own (customer's decision of 11.12.2026).
  await expect(filter("rented")).toHaveCount(0);
  // The booked vehicle and the restricted one are free; the one in a rental is not.
  await expect(filter("all")).toHaveText(`${t("rentals.park_all")} (3)`);
  await expect(filter("free")).toHaveText(`${t("rentals.park_free")} (2)`);
  await filter("free").click();
  await expect(rows).toHaveCount(2);
  await expect(rows.filter({ hasText: "Toyota Yaris" })).toHaveCount(0);
  await filter("all").click();
  await expect(rows).toHaveCount(3);
  // The choice of a column: by the name; with nothing found the headings stay.
  await headOf(heads[0]).click();
  await lineOf(heads[0]).fill("mazda");
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText("Mazda 3");
  await lineOf(heads[0]).fill("нет такого");
  await expect(rows).toHaveCount(0);
  await expect(page.getByText(t("rentals.none_found"), { exact: true })).toBeVisible();
  await expect(page.locator("table thead th:visible")).toHaveCount(8);
  await lineOf(heads[0]).fill("");
  await page.keyboard.press("Escape");
  await expect(rows).toHaveCount(3);
  // The two arrows order the park too.
  await page.locator("thead").getByRole("button", { name: t("vehicles.sort_by", { column: heads[0] }), exact: true }).click();
  expect(await rows.locator("td.name-cell a").first().textContent()).toBe("Honda Civic");

  // A restricted vehicle is greyed, but its card is still opened from its name.
  await row("Mazda 3").getByRole("link", { name: "Mazda 3", exact: true }).click();
  // The card opens in a window over the park, as in the garage (customer's remark of
  // 02.01.2027).
  const overPark = page.getByRole("dialog").getByTestId("vehicle-window");
  await expect(overPark.getByRole("heading", { level: 1 })).toContainText("Mazda 3");
  await expect(page).toHaveURL(/\/rentals\?tab=park/);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(rows).toHaveCount(3);

  // A booking begun from the row has its vehicle chosen.
  await row("Honda Civic").locator(".state-dot").click();
  await page.getByRole("menuitem", { name: t("rentals.park_menu_booking"), exact: true }).click();
  await expect(page).toHaveURL(/\/rentals\/book\?vehicle=/);
  // The field is found by its own label: the label «Т/С» is a part of other names too.
  const vehicleField = page.locator("label.field", { has: page.locator("> span", { hasText: new RegExp(`^${t("rentals.vehicle")}$`) }) });
  await expect(vehicleField.locator("select")).toHaveValue(honda.id);

  // The card of a vehicle without photos: the picture of its type stands in their place.
  await page.goto(`${s.base}/vehicles/${honda.id}`);
  await expect(page.locator(".vehicle-photo-main.none")).toBeVisible();
  // The same picture as in the lists stands there (customer's remark of 23.11.2026).
  await expect(page.locator(".vehicle-photo-main.none img.vehicle-type-icon")).toBeVisible();

  // An inspection with the photos of two angles.
  const inspection = await startIssueInspection(page, s, rental);
  await page.getByLabel(t("inspections.odometer", { unit: "km" })).fill("10000");
  await page.getByLabel(t("inspections.fuel")).fill("8");
  const angles: [string, string][] = [
    ["front", "#2f6f4f"],
    ["rear", "#7a3b3b"],
  ];
  for (const [angle, color] of angles) {
    const name = t(`inspections.position_${angle}`);
    const position = page.locator(".position", { hasText: name }).first();
    await position.locator("input[type=file]:not([capture])").setInputFiles({
      name: `${angle}.png`,
      mimeType: "image/png",
      buffer: await picture(page, name, color),
    });
    await expect(position.locator(".position-head .badge")).toHaveText(/^1 \/ \d+$/);
  }
  await page.getByRole("radio", { name: t("inspections.conducted_yes") }).check();
  await page.getByRole("button", { name: t("inspections.complete") }).click();
  await expect(page.getByRole("heading", { level: 1 })).toContainText(t("inspections.state_saved"));

  // The front stands large; a small one pressed takes its place.
  await page.goto(`${s.base}/vehicles/${s.vehicle}`);
  const photos = page.locator(".vehicle-photos");
  await expect(photos.locator(".vehicle-photo-main img")).toHaveAttribute("alt", t("inspections.position_front"));
  await photos.getByRole("button", { name: t("inspections.position_rear"), exact: true }).click();
  await expect(photos.locator(".vehicle-photo-main img")).toHaveAttribute("alt", t("inspections.position_rear"));
  await expect(photos.getByRole("button", { name: t("inspections.position_front"), exact: true })).toBeVisible();
  await photos.getByRole("link", { name: new RegExp(`^${t("vehicles.photos_from", { when: "" })}`) }).click();
  await expect(page).toHaveURL(new RegExp(`/inspections/${inspection}$`));

  // The columns of every location stand in one vertical, whatever the rows hold (customer's
  // remark of 18.11.2026): a second location, with a vehicle of a long name and no marks.
  const other = ((await ok(page, "POST", `/c/${s.cmp}/locations`, { name: "Чалонг" })).location as { id: string }).id;
  await ok(page, "POST", `/c/${s.cmp}/locations/${other}/contexts`, { type: "rental" });
  await ok(page, "POST", `/c/${s.cmp}/vehicles`, {
    name: "Mitsubishi Pajero Sport Elite Edition 2024",
    location_id: other,
    odometer_unit: "km",
  });
  // Both parks are one list each: the locations are named in their column and chosen by its
  // ticks (customer's decision of 07.12.2026).
  await page.goto(`${s.base}/rentals?tab=park`);
  await expect(page.locator("section.card table")).toHaveCount(1);
  await expect(rows).toHaveCount(4);
  await page.locator("thead").getByRole("button", { name: t("vehicles.location"), exact: true }).click();
  await page.locator(".head-pop").getByRole("checkbox", { name: "Чалонг", exact: true }).check();
  await expect(rows).toHaveCount(1);
  // The choice would stay for the next visit: it is taken off.
  await page.locator(".head-pop").getByRole("button", { name: t("vehicles.filter_reset"), exact: true }).click();
  await page.keyboard.press("Escape");
  // The garage is one list: the locations are named in their column and chosen by its ticks
  // (customer's decision of 07.12.2026).
  await page.goto(`${s.base}/vehicles`);
  await expect(page.locator("section.card table")).toHaveCount(1);
  await expect(rows).toHaveCount(4);
  await page.locator("thead").getByRole("button", { name: t("vehicles.location"), exact: true }).click();
  await expect(page.locator(".head-pop").getByRole("checkbox")).toHaveCount(2);
  await page.locator(".head-pop").getByRole("checkbox", { name: "Чалонг", exact: true }).check();
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText("Mitsubishi Pajero Sport Elite Edition 2024");
  await page.locator(".head-pop").getByRole("button", { name: t("vehicles.filter_reset"), exact: true }).click();
  await page.keyboard.press("Escape");
  // A vehicle nothing was done with is taken away as created by mistake, with a reason, and
  // goes to the archive — from the settings of its card; the menu of the list has no such line.
  const jazz = ((await ok(page, "POST", `/c/${s.cmp}/vehicles`, { name: "Wrong Jazz", location_id: s.location, odometer_unit: "km" })).vehicle as { id: string }).id;
  await page.goto(`${s.base}/vehicles/${jazz}?tab=settings&part=card`);
  await page.getByRole("button", { name: t("vehicles.mistake_button"), exact: true }).click();
  const wrong = page.getByRole("dialog");
  const away = wrong.getByRole("button", { name: t("vehicles.archive_confirm"), exact: true });
  await expect(away).toBeDisabled();
  await wrong.getByLabel(t("vehicles.lifecycle_reason")).fill("Заведено дважды");
  await away.click();
  await expect(wrong).toHaveCount(0);
  await page.goto(`${s.base}/vehicles`);
  await expect(garageRow("Honda Civic")).toBeVisible();
  await expect(page.getByRole("link", { name: "Wrong Jazz" })).toHaveCount(0);
  // The archive is a list of its own: every archived card, with what it was, since when it is
  // there and why; nothing is created in it and it has no kinds of the fleet.
  await page.getByRole("tab", { name: t("vehicles.archive_switch"), exact: true }).click();
  await expect(page).toHaveURL(/tab=archive/);
  await expect(page.locator("table thead th:visible")).toHaveText([bodyWord, heads[0], heads[1], heads[2], t("vehicles.odometer"), t("tags.title"), t("vehicles.relation"), t("vehicles.archive_column")]);
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText(t("vehicles.relation_own"));
  await expect(rows).toContainText("Заведено дважды");
  await expect(page.getByTestId("garage-bar")).toHaveCount(0);
  await expect(page.getByTestId("garage-side").getByRole("link")).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Wrong Jazz" })).toBeVisible();
  // A vehicle put on a warehouse stays in the park of the garage, marked «in warehouse» and
  // with no menu; the park of the rental does not show it (customer's words of 07.12.2026).
  const kept = (await ok(page, "POST", `/c/${s.cmp}/vehicles`, { name: "Stored Vios", location_id: s.location, odometer_unit: "km" })).vehicle as { id: string; version: number };
  await ok(page, "POST", `/c/${s.cmp}/modules/warehouse/connect`, { locations: [s.location] });
  const placesNow = (await ok(page, "GET", `/c/${s.cmp}/locations`)).locations as { id: string; contexts: { id: string; type: string }[] }[];
  const shelf = placesNow.find((one) => one.id === s.location)!.contexts.find((one) => one.type === "warehouse")!;
  // Only a vehicle without contexts of work goes to a warehouse (§ 8.1.5).
  const bare = (await ok(page, "PATCH", `/c/${s.cmp}/vehicles/${kept.id}`, { contexts: [], expected_version: kept.version })).vehicle as { version: number };
  await ok(page, "POST", `/c/${s.cmp}/vehicles/${kept.id}/to-warehouse`, { context_id: shelf.id, expected_version: bare.version });
  await page.goto(`${s.base}/vehicles`);
  await expect(garageRow("Stored Vios")).toHaveClass(/limited/);
  await expect(garageRow("Stored Vios")).toContainText(t("vehicles.stored_badge"));
  await expect(garageRow("Stored Vios").getByRole("button")).toHaveCount(0);
  await page.goto(`${s.base}/rentals?tab=park`);
  await expect(rows).toHaveCount(4);
  await expect(page.getByRole("link", { name: "Stored Vios" })).toHaveCount(0);
  // From the warehouse it is moved to the garage in its card, straight into a usage: the
  // contexts connected in its location are offered, the only one stands marked (customer's
  // decision of 07.12.2026).
  await page.goto(`${s.base}/vehicles/${kept.id}?tab=settings&part=card`);
  await page.getByRole("button", { name: t("vehicles.garage_button"), exact: true }).click();
  const moving = page.getByRole("dialog");
  await expect(moving.getByTestId("garage-use")).toContainText(t("vehicles.garage_use"));
  const use = moving.getByRole("checkbox", { name: t("contexts.rental"), exact: true });
  await expect(use).toBeChecked();
  await use.uncheck();
  await expect(moving.getByRole("button", { name: t("vehicles.garage_button"), exact: true })).toBeDisabled();
  await use.check();
  await moving.getByRole("button", { name: t("vehicles.garage_button"), exact: true }).click();
  await expect(moving).toHaveCount(0);
  await expect(page.getByRole("button", { name: t("vehicles.garage_button"), exact: true })).toHaveCount(0);
  await page.goto(`${s.base}/rentals?tab=park`);
  await expect(page.getByRole("link", { name: "Stored Vios" })).toBeVisible();
  // Back to the warehouse: what follows counts the park without it.
  // The button of the move to a warehouse is always in the card, so that it is found; the move
  // switches the rental off by itself, and the window says so (customer's decisions of
  // 07.12.2026).
  await page.goto(`${s.base}/vehicles/${kept.id}?tab=settings&part=card`);
  await page.getByRole("button", { name: t("vehicles.transfer_button"), exact: true }).click();
  await expect(moving.getByTestId("transfer-used")).toContainText(t("contexts.rental"));
  // «Cancel» stands beside the action and closes the window with nothing done.
  await moving.getByRole("button", { name: t("common.cancel"), exact: true }).click();
  await expect(moving).toHaveCount(0);
  await page.getByRole("button", { name: t("vehicles.transfer_button"), exact: true }).click();
  // The only warehouse stands chosen.
  await expect(moving.getByLabel(t("vehicles.transfer_target"))).toHaveValue(shelf.id);
  await moving.getByRole("button", { name: t("vehicles.transfer_button"), exact: true }).click();
  await expect(moving).toHaveCount(0);
  await expect(page.getByRole("button", { name: t("vehicles.garage_button"), exact: true })).toBeVisible();
  // On the warehouse the vehicle stands in the list of the stock as one more line of the same
  // table, of the category of vehicles; it opens its own card (customer's remark of 07.12.2026).
  await page.goto(`${s.base}/warehouse?tab=stock`);
  const lying = page.getByTestId("stock-vehicle");
  await expect(lying).toHaveCount(1);
  await expect(lying).toContainText(t("stock.category_vehicle"));
  await expect(lying.locator("xpath=ancestor::table")).toHaveClass(/stock-table/);
  await expect(page.getByRole("heading", { name: t("vehicles.stored_title"), exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: t("stock.more_columns"), exact: true }).click();
  // The prices are read there, not typed (customer's decision of 08.12.2026).
  await expect(lying.getByRole("textbox")).toHaveCount(0);
  // Its line opens its page of the stock, as the line of an item does — not the card of the
  // vehicle, which is a link there (customer's decision of 08.12.2026, instead of the card):
  // the unit with its purchase price and the sale price, which is set here.
  await lying.getByRole("link", { name: "Stored Vios", exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/warehouse/stock/vehicle/${kept.id}`));
  await expect(page.getByRole("heading", { name: "Stored Vios", exact: true })).toBeVisible();
  const unit = page.getByTestId("stock-vehicle-unit");
  await expect(unit).toHaveCount(1);
  // As the page of an item (customer's decision of 08.12.2026): the way back and the card in
  // one line; one block with the name and what the vehicle is — without its plate; under it
  // the warehouse with its one unit as a plain list, not a block; the currency stands beside
  // each price, not under it.
  await expect(page.locator(".unit-card")).toContainText(t("stock.category_vehicle"));
  await expect(page.locator(".unit-card")).not.toContainText(t("vehicles.plate"));
  await expect(page.locator(".unit-card table")).toHaveCount(0);
  await expect(page.locator(".stock-place:not(.card) table.units-table thead th")).toContainText([
    t("stock.asset_id"),
    t("receipts.unit_cost"),
    t("stock.sale_price"),
  ]);
  await expect(unit).toContainText("VHL-");
  const [backAt, cardAt] = [
    (await page.getByRole("link", { name: `← ${t("warehouse.tab_stock")}`, exact: true }).boundingBox())!,
    (await page.getByRole("link", { name: t("stock.to_card"), exact: true }).boundingBox())!,
  ];
  expect(Math.abs(backAt.y + backAt.height / 2 - (cardAt.y + cardAt.height / 2))).toBeLessThan(3);
  // Nothing is typed in the line (customer's decision of 08.12.2026): the vehicle is marked,
  // as a unit of an item is, and what is done with it stands at the right of the name of the
  // warehouse — the sale price, the purchase price while there is none, the storage place,
  // into an order, written off. It does not go to a service from the warehouse.
  await expect(unit.getByRole("textbox")).toHaveCount(0);
  await expect(page.locator(".stock-place table.units-table thead th")).toContainText([t("stock.tags")]);
  await ok(page, "POST", `/c/${s.cmp}/warehouse/places`, { context_id: shelf.id, name: "Yard 1" });
  const bar = page.locator(".place-head .units-bar");
  const act = (name: string) => bar.getByRole("button", { name, exact: true });
  await expect(bar).toHaveCount(0);
  // A click anywhere in the row marks it, a second one takes the mark off.
  await unit.locator("td").nth(2).click();
  await expect(unit.getByRole("checkbox")).toBeChecked();
  await unit.locator("td.cost-col").click();
  await expect(unit.getByRole("checkbox")).not.toBeChecked();
  await unit.locator("td").nth(2).click();
  const [placeAt, barAt] = [(await page.locator(".place-head h2").boundingBox())!, (await bar.boundingBox())!];
  expect(barAt.x).toBeGreaterThan(placeAt.x + placeAt.width - 1);
  expect(Math.abs(barAt.y + barAt.height / 2 - (placeAt.y + placeAt.height / 2))).toBeLessThan(12);
  await expect(act(t("send.to_service"))).toHaveCount(0);
  // The purchase price is put by its button while the vehicle has none.
  // Every action of the bar opens a window above the page (customer's remark of 09.12.2026).
  const win = page.getByRole("dialog");
  const save = win.getByRole("button", { name: t("common.save"), exact: true });
  await act(t("receipts.unit_cost")).click();
  await expect(page.getByRole("dialog", { name: `${t("receipts.unit_cost")}: Stored Vios` })).toBeVisible();
  await win.getByRole("textbox").fill("400000");
  await save.click();
  await expect(bar).toHaveCount(0);
  await expect(unit.locator("td.cost-col")).toContainText("400000 THB");
  await unit.getByRole("checkbox").check();
  await expect(act(t("receipts.unit_cost"))).toHaveCount(0);
  await act(t("stock.sale_price")).click();
  await win.getByRole("textbox").fill("450000");
  await save.click();
  await expect(unit.locator("td.price-col .price-shown")).toHaveText("450000.00 THB");
  await expect(bar).toHaveCount(0);
  // The storage place is one of the places of the warehouse it lies on.
  await unit.getByRole("checkbox").check();
  await act(t("stock.tags")).click();
  await expect(page.getByRole("dialog", { name: `${t("stock.tags")}: Stored Vios` })).toBeVisible();
  await win.locator("select").selectOption("Yard 1");
  // The window stands in the middle of the screen.
  const [winAt, view] = [(await win.boundingBox())!, page.viewportSize()!];
  expect(Math.abs(winAt.y + winAt.height / 2 - view.height / 2)).toBeLessThan(4);
  await save.click();
  await expect(page.getByTestId("stock-vehicle-place")).toHaveText("Yard 1");
  await expect(bar).toHaveCount(0);
  // Into an order — which sells it to the client of the order: there is no internal order.
  await unit.getByRole("checkbox").check();
  await act(t("send.to_order")).click();
  const toOrder = page.getByRole("dialog", { name: t("send.to_order") });
  await expect(toOrder).toBeVisible();
  const orderAt = (await toOrder.boundingBox())!;
  expect(Math.abs(orderAt.y + orderAt.height / 2 - page.viewportSize()!.height / 2)).toBeLessThan(4);
  await expect(toOrder).toContainText("Stored Vios");
  await toOrder.getByRole("button", { name: t("common.cancel"), exact: true }).click();
  await expect(toOrder).toHaveCount(0);
  // Written off with a reason of the list of the company, as goods are.
  await act(t("operations.new_write_off")).click();
  const off = page.getByRole("dialog", { name: `${t("operations.new_write_off")}: Stored Vios` });
  const confirm = off.getByRole("button", { name: t("operations.new_write_off"), exact: true });
  await expect(confirm).toBeDisabled();
  await off.getByLabel(t("operations.reason")).selectOption({ label: t("reasons.other") });
  await expect(confirm).toBeDisabled();
  await off.getByLabel(t("warehouse.comment")).fill("x");
  await expect(confirm).toBeEnabled();
  await off.getByRole("button", { name: t("common.cancel"), exact: true }).click();
  await expect(off).toHaveCount(0);
  await page.reload();
  await expect(page.getByTestId("stock-vehicle-unit").locator("td.cost-col")).toContainText("400000 THB");
  await expect(page.getByTestId("stock-vehicle-unit").locator(".price-shown")).toHaveText("450000.00 THB");
  await expect(page.getByTestId("stock-vehicle-place")).toHaveText("Yard 1");
  // The card opens in a window over the page of the stock (customer's remark of 02.01.2027);
  // its way back to that page closes the window.
  await page.getByRole("link", { name: t("stock.to_card"), exact: true }).click();
  await expect(page.getByTestId("vehicle-window").getByRole("heading", { level: 1 })).toContainText("Stored Vios");
  // And back: the card of a vehicle that lies on a warehouse leads to its page of the stock
  // (customer's remark of 08.12.2026).
  await page.getByRole("link", { name: t("vehicles.in_warehouse_open"), exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/warehouse/stock/vehicle/${kept.id}`));
  await expect(page.getByTestId("stock-vehicle-unit")).toHaveCount(1);
  await expect(page.getByTestId("vehicle-window")).toHaveCount(0);
  await page.goto(`${s.base}/rentals?tab=park`);
  // The park has no period (customer's decision of 20.11.2026): the occupancy is of now.
  await expect(page.getByRole("button", { name: t("period.choose"), exact: true })).toHaveCount(0);

  // The days of a list (customer's decisions of 20.11.2026 and 13.12.2026): the calendar alone
  // while everything is shown; its window is our calendar with today chosen — «OK» is today, a
  // date and «OK» is one day, a date, another one and «OK» a period, a click outside leaves
  // things as they are, the small «Reset» takes the dates away; the chosen dates stand beside
  // the calendar — one day with the arrows that turn it — and are remembered for the next visit. There
  // are no ready periods. The booking of Honda Civic begins in two days.
  await page.goto(`${s.base}/rentals?tab=rentals`);
  const list = page.locator("table tbody tr");
  await expect(list).toHaveCount(2);
  const booking = list.filter({ hasText: "Honda Civic" });
  const calendar = page.getByRole("button", { name: t("period.choose"), exact: true });
  const window = page.getByRole("dialog", { name: t("period.choose") });
  const arrow = (key: string) => page.getByRole("button", { name: t(`period.${key}`), exact: true });
  const date = (days: number) => bangkok(days, "").slice(0, 10);
  const press = async (scope: import("@playwright/test").Locator, day: string) => {
    const cell = scope.locator(`[data-date="${day}"]:not(.outside)`);
    if ((await cell.count()) === 0) await scope.getByRole("button", { name: t("calendar.next_month"), exact: true }).click();
    await cell.click();
  };
  const okay = (scope: import("@playwright/test").Locator) => scope.getByRole("button", { name: t("calendar.ok"), exact: true });
  await expect(calendar).toHaveAttribute("data-from", "");
  await expect(arrow("forward")).toHaveCount(0);
  // The search keeps its place whatever is chosen (customer's remark of 20.11.2026): the control
  // of the days stands right before it and grows to the left.
  const search = page.getByRole("search").last().locator("input");
  const searchAt = async () => Math.round((await search.boundingBox())!.x);
  const still = await searchAt();
  const gap = async () => Math.round((await search.boundingBox())!.x - ((await calendar.boundingBox())!.x + (await calendar.boundingBox())!.width));
  expect(await gap()).toBeLessThan(60);
  // The calendar opens with today chosen: «OK» at once is today, and the arrows turn it day
  // by day.
  await calendar.click();
  await expect(window.locator(`[data-date="${date(0)}"]`)).toHaveAttribute("aria-pressed", "true");
  await expect(window.getByRole("button")).toHaveCount((await window.locator(".calendar-day").count()) + 6);
  await okay(window).click();
  await expect(window).toHaveCount(0);
  await expect(calendar).toHaveAttribute("data-from", date(0));
  await expect(booking).toHaveCount(0);
  await arrow("forward").click();
  await expect(list).toHaveCount(0);
  await arrow("forward").click();
  await expect(calendar).toHaveAttribute("data-from", date(2));
  await expect(booking).toHaveCount(1);
  await arrow("back").click();
  await expect(calendar).toHaveAttribute("data-from", date(1));
  // The control keeps its width whatever the digits of the date (customer's remark of
  // 20.11.2026): thirty days turned one by one.
  const widths = new Set<number>();
  for (let i = 0; i < 30; i += 1) {
    widths.add(Math.round((await calendar.boundingBox())!.width));
    await arrow("forward").click();
  }
  expect([...widths].length, [...widths].join(",")).toBe(1);
  for (let i = 0; i < 30; i += 1) await arrow("back").click();
  await expect(calendar).toHaveAttribute("data-from", date(1));
  // One date in the calendar: the day after the booking begins — nothing starts on it.
  await calendar.click();
  await press(window, date(3));
  await okay(window).click();
  await expect(window).toHaveCount(0);
  await expect(list).toHaveCount(0);
  // A period: from tomorrow to the day the booking begins. The arrows turn it by its own length
  // — two days by two days (customer's decision of 30.12.2026, in place of the one of 13.12.2026).
  await calendar.click();
  await press(window, date(1));
  await press(window, date(2));
  await expect(window.locator(".calendar-day.marked")).toHaveCount(2);
  await okay(window).click();
  await expect(booking).toHaveCount(1);
  expect(await searchAt()).toBe(still);
  await expect(calendar).toHaveAttribute("data-from", date(1));
  await expect(calendar).toHaveAttribute("data-to", date(2));
  await arrow("forward").click();
  await expect(calendar).toHaveAttribute("data-from", date(3));
  await expect(calendar).toHaveAttribute("data-to", date(4));
  await arrow("back").click();
  await expect(calendar).toHaveAttribute("data-from", date(1));
  await expect(calendar).toHaveAttribute("data-to", date(2));
  await expect(booking).toHaveCount(1);
  // There is no «Cancel»: a click outside the window changes nothing, though the calendar
  // offered today again (customer's decision of 13.12.2026).
  await calendar.click();
  await expect(window.locator(`[data-date="${date(0)}"]`)).toHaveAttribute("aria-pressed", "true");
  await press(window, date(5));
  await expect(window.getByRole("button", { name: t("common.cancel"), exact: true })).toHaveCount(0);
  await page.mouse.click(300, 600);
  await expect(window).toHaveCount(0);
  await expect(calendar).toHaveAttribute("data-from", date(1));
  // The choice is remembered: the next visit begins with it.
  await page.reload();
  await expect(calendar).toHaveAttribute("data-from", date(1));
  await expect(calendar).toHaveAttribute("data-to", date(2));
  await expect(booking).toHaveCount(1);
  // «Reset» takes the dates away: everything is shown again, and that is remembered too.
  await calendar.click();
  await window.getByRole("button", { name: t("calendar.reset"), exact: true }).click();
  await expect(calendar).toHaveAttribute("data-from", "");
  await expect(arrow("forward")).toHaveCount(0);
  await expect(list).toHaveCount(2);
  // The ordered services are filtered by the same control.
  await page.goto(`${s.base}/rentals?tab=services`);
  // «New service», «Booking» (customer's decision of 14.12.2026): a service is sold here, it
  // is created on «Tariffs and services».
  await expect(page.locator(".section-actions").getByRole("link")).toHaveText([t("rentals.side_service"), t("rentals.side_booking")]);
  await expect(page.getByRole("button", { name: t("period.choose"), exact: true })).toBeVisible();

  // The schedule (customer's decisions of 20.11.2026): one calendar for every span — a day
  // shows the date whole, a week has it in the middle, a month is its calendar month; the arrows
  // turn a day, a week or a month; the chosen span pressed again brings today back.
  await page.goto(`${s.base}/rentals?tab=schedule`);
  // The name of a vehicle opens its card in a window over the schedule (customer's remark of
  // 02.01.2027).
  await page.getByRole("link", { name: "Toyota Yaris", exact: true }).first().click();
  await expect(page.getByRole("dialog").getByTestId("vehicle-window").getByRole("heading", { level: 1 })).toContainText("Toyota Yaris");
  await expect(page).toHaveURL(/\/rentals\?tab=schedule/);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  const go = page.getByRole("button", { name: t("schedule.go_to"), exact: true });
  // The colours are explained in the line of the calendar, at its right, in two lines; the span
  // and the date stand at the left (customer's decisions of 11.12.2026); the bar does not
  // repeat the dates the strip shows.
  const colours = page.locator(".schedule-bar").getByRole("note", { name: t("schedule.legend") });
  await expect(colours).toContainText(t("schedule.kind_booking"));
  const [coloursBox, spanBox] = [(await colours.boundingBox())!, (await page.getByRole("group", { name: t("schedule.span") }).boundingBox())!];
  expect(coloursBox.x).toBeGreaterThan(spanBox.x + spanBox.width + 60);
  const marks = await colours.locator("> span").evaluateAll((els) => els.map((el) => Math.round(el.getBoundingClientRect().top)));
  // In one line (customer's decision of 14.12.2026, in place of the two lines of 11.12.2026).
  expect(new Set(marks).size).toBe(1);
  await expect(page.locator(".section-actions").getByRole("note")).toHaveCount(0);
  // The buttons at the side are short and carry no plus: «Rental», «Booking».
  await expect(page.locator(".section-actions").getByRole("link")).toHaveText([t("rentals.side_rental"), t("rentals.side_booking")]);
  await expect(page.locator(".section-actions svg")).toHaveCount(0);
  // They stand below the line of the tabs of the section (customer's decision of 13.12.2026).
  const [buttonsAt, tabsLine] = [(await page.locator(".section-actions").boundingBox())!, (await page.locator(".tabs-bar").first().boundingBox())!];
  expect(buttonsAt.y).toBeGreaterThanOrEqual(tabsLine.y + tabsLine.height - 1);
  // The span, the date and the colours stand in no block of their own, in the line of the
  // buttons of the section: the colours after the date, the buttons at the right (customer's
  // decision of 14.12.2026).
  await expect(page.locator(".card .schedule-bar")).toHaveCount(0);
  const scheduleBarAt = (await page.locator(".schedule-bar").boundingBox())!;
  expect(scheduleBarAt.x + scheduleBarAt.width).toBeLessThanOrEqual(buttonsAt.x);
  expect(Math.abs(scheduleBarAt.y + scheduleBarAt.height / 2 - (buttonsAt.y + buttonsAt.height / 2))).toBeLessThan(12);
  const scheduleDateAt = (await go.boundingBox())!;
  // The colours stand right after the date, close to it, in the order: a rental, a booking, a
  // service operation, a movement (customer's decisions of 14.12.2026).
  expect(coloursBox.x - (scheduleDateAt.x + scheduleDateAt.width + 40)).toBeLessThan(40);
  await expect(colours.locator("> span")).toHaveText(["rental", "booking", "service", "delivery"].map((k) => t(`schedule.kind_${k}`)));
  // A narrower screen (customer's decision of 14.12.2026): the span and the date keep one
  // line, the colours go under them, the buttons stand one under the other — «New rental» first.
  const fullScreen = page.viewportSize()!;
  await page.setViewportSize({ width: 1100, height: fullScreen.height });
  const narrowDate = (await go.boundingBox())!;
  const narrowSpan = (await page.getByRole("group", { name: t("schedule.span") }).boundingBox())!;
  expect(Math.abs(narrowDate.y + narrowDate.height / 2 - (narrowSpan.y + narrowSpan.height / 2))).toBeLessThan(8);
  expect((await colours.boundingBox())!.y).toBeGreaterThanOrEqual(narrowDate.y + narrowDate.height);
  // The first mark begins where the word of the first span does, not at the line of its frame
  // (customer's remark of 14.12.2026).
  const firstWord = await page.getByRole("button", { name: t("schedule.span_day"), exact: true }).evaluate((el) => {
    const range = document.createRange();
    range.selectNodeContents(el);
    return range.getBoundingClientRect().left;
  });
  expect(Math.abs((await colours.locator(".schedule-mark").first().boundingBox())!.x - firstWord)).toBeLessThan(3);
  const [upper, lower] = await page.locator(".section-actions").getByRole("link").evaluateAll((els) => els.map((el) => el.getBoundingClientRect().toJSON()));
  expect(lower.y).toBeGreaterThanOrEqual(upper.y + upper.height);
  expect(Math.abs(lower.x - upper.x)).toBeLessThan(2);
  // The strip takes the whole width under them.
  const narrowStrip = (await page.locator(".schedule-strip").boundingBox())!;
  expect(narrowStrip.y).toBeGreaterThanOrEqual(lower.y + lower.height);
  expect(Math.abs(narrowStrip.x + narrowStrip.width - (upper.x + upper.width))).toBeLessThan(2);
  await page.setViewportSize(fullScreen);
  const span = (key: string) => page.getByRole("button", { name: t(`schedule.span_${key}`), exact: true });
  const turn = (key: string) => page.getByRole("button", { name: t(`schedule.${key}`), exact: true });
  await expect(span("week")).toHaveAttribute("aria-pressed", "true");
  const today = (await go.getAttribute("data-from"))!;
  const plus = (days: number, base = today) => {
    const moved = new Date(`${base}T12:00:00Z`);
    moved.setUTCDate(moved.getUTCDate() + days);
    return moved.toISOString().slice(0, 10);
  };
  // A week is shown whole, from and to: the chosen day stands in its middle — three days
  // before it and three after it (customer's decision of 14.12.2026).
  const shown = (value: string) => `${value.slice(8)}.${value.slice(5, 7)}.${value.slice(0, 4)}`;
  await expect(go).toHaveText(new RegExp(`^\\s*${shown(plus(-3))} – ${shown(plus(3))}$`.replaceAll(".", "\\.")));
  await turn("forward").click();
  await expect(go).toHaveAttribute("data-from", plus(7));
  await expect(go).toHaveText(new RegExp(`${shown(plus(4))} – ${shown(plus(10))}$`.replaceAll(".", "\\.")));
  await span("week").click();
  await expect(go).toHaveAttribute("data-from", today);
  // The colours keep their place whatever the date shows — a week, a day, a month or a period
  // (customer's decisions of 14.12.2026), while the frame of the date is as wide as its text: a
  // day is narrower than a week.
  const coloursAt = async () => Math.round((await colours.boundingBox())!.x);
  const coloursKept = await coloursAt();
  const weekFrame = (await page.locator(".schedule-nav").boundingBox())!.width;
  await span("day").click();
  expect(await coloursAt()).toBe(coloursKept);
  expect((await page.locator(".schedule-nav").boundingBox())!.width).toBeLessThan(weekFrame - 60);
  await turn("forward").click();
  await expect(go).toHaveAttribute("data-from", plus(1));
  await turn("back").click();
  await turn("back").click();
  await expect(go).toHaveAttribute("data-from", plus(-1));
  await span("day").click();
  await expect(go).toHaveAttribute("data-from", today);
  await span("month").click();
  await turn("forward").click();
  const next = new Date(`${today}T12:00:00Z`);
  next.setUTCDate(1);
  next.setUTCMonth(next.getUTCMonth() + 1);
  await expect(go).toHaveAttribute("data-from", next.toISOString().slice(0, 10));
  expect(await coloursAt()).toBe(coloursKept);
  // A month is named, not dated (customer's decision of 14.12.2026).
  const monthName = new Intl.DateTimeFormat("ru", { month: "long", timeZone: "UTC" }).format(next);
  await expect(go).toHaveText(new RegExp(`^\\s*${monthName[0].toUpperCase()}${monthName.slice(1)} ${next.getUTCFullYear()}$`));
  await span("month").click();
  await expect(go).toHaveAttribute("data-from", today);

  // The span and the date stand side by side, in one line.
  const [spans, nav] = [(await span("day").boundingBox())!, (await go.boundingBox())!];
  expect(Math.abs(spans.y + spans.height / 2 - (nav.y + nav.height / 2))).toBeLessThan(8);
  // The locations are chosen in the strip itself: «Locations» stands over the names of the
  // vehicles, at the left of the days, and opens the same choice as a heading of the park —
  // «Show all» and the locations to tick; the bar has no list of locations (customer's decision
  // of 11.12.2026).
  const places = page.locator(".schedule-strip").getByRole("button", { name: t("schedule.locations"), exact: true });
  const choice = page.locator(".schedule-strip .head-pop");
  await expect(page.locator(".schedule-bar .places-button")).toHaveCount(0);
  const left = (await places.boundingBox())!;
  // The schedule is not divided into the own and the managed vehicles (customer's decision of
  // 11.12.2026); the strip takes the whole width of the page, to the right edge of the buttons
  // of the section.
  await expect(page.locator(".schedule-bar").getByRole("button", { name: t("vehicles.tab_own"), exact: true })).toHaveCount(0);
  await expect(page.locator(".schedule-bar").getByRole("button", { name: t("vehicles.tab_managed"), exact: true })).toHaveCount(0);
  const wide = (await page.locator(".schedule-strip").boundingBox())!;
  const side = (await page.locator(".section-actions").boundingBox())!;
  expect(Math.abs(wide.x + wide.width - (side.x + side.width))).toBeLessThan(4);
  expect(wide.y).toBeGreaterThan(side.y + side.height);
  // One shape in the line: the span is as high as the date and the list of locations.
  const frame = (await page.getByRole("group", { name: t("schedule.span") }).boundingBox())!;
  expect(Math.abs(frame.height - nav.height)).toBeLessThan(3);
  const pajero = page.getByRole("link", { name: /Mitsubishi Pajero/ });
  await expect(pajero).toBeVisible();
  // «Locations» stands over the names: at their left edge, above the first of them.
  const firstName = (await page.locator(".schedule-strip").getByRole("link").first().boundingBox())!;
  expect(Math.abs(left.x - firstName.x)).toBeLessThan(6);
  expect(left.y).toBeLessThan(firstName.y);
  await places.click();
  await expect(choice.getByRole("button", { name: t("vehicles.filter_reset"), exact: true })).toHaveAttribute("aria-pressed", "true");
  // The list is as wide as its words.
  expect((await choice.boundingBox())!.width).toBeLessThan(200);
  await choice.getByRole("checkbox", { name: "Пхукет", exact: true }).check();
  await expect(pajero).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Honda Civic" })).toBeVisible();
  await choice.getByRole("button", { name: t("vehicles.filter_reset"), exact: true }).click();
  await expect(pajero).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(choice).toHaveCount(0);

  // The calendar of the schedule: one date is the day; two dates are a period of its own, of
  // any length — more than a month is scrolled sideways. A period is only shown: it has no
  // arrows (customer's decision of 13.12.2026).
  const picker = page.getByRole("dialog", { name: t("schedule.go_to") });
  await go.click();
  await press(picker, plus(2));
  await okay(picker).click();
  await expect(picker).toHaveCount(0);
  await expect(go).toHaveAttribute("data-from", plus(2));
  await expect(span("month")).toHaveAttribute("aria-pressed", "true");
  await go.click();
  await press(picker, plus(2));
  // The double arrow turns a year, the single one a month: 80 days ahead is found by the months.
  const far = plus(80);
  for (let i = 0; i < 4 && (await picker.locator(`[data-date="${far}"]:not(.outside)`).count()) === 0; i += 1) {
    await picker.getByRole("button", { name: t("calendar.next_month"), exact: true }).click();
  }
  await picker.locator(`[data-date="${far}"]:not(.outside)`).click();
  await okay(picker).click();
  await expect(go).toHaveAttribute("data-from", plus(2));
  await expect(go).toHaveAttribute("data-to", far);
  for (const key of ["day", "week", "month"]) await expect(span(key)).toHaveAttribute("aria-pressed", "false");
  // The strip is wider than its frame and is scrolled.
  const strip = page.locator(".card", { has: page.getByRole("link", { name: "Honda Civic" }) }).last();
  await expect.poll(() => strip.evaluate((e) => e.scrollWidth > e.clientWidth + 100)).toBe(true);
  await expect(turn("forward")).toHaveCount(0);
  await expect(turn("back")).toHaveCount(0);
  expect(await coloursAt()).toBe(coloursKept);
  // A span takes the period away and keeps the chosen day; pressed again, it brings today back.
  await span("week").click();
  await expect(span("week")).toHaveAttribute("aria-pressed", "true");
  await expect(go).toHaveAttribute("data-from", plus(2));
  await span("week").click();
  await expect(go).toHaveAttribute("data-from", today);
  // «Reset» of the calendar brings today back from any day (customer's remark of 13.12.2026).
  await go.click();
  await press(picker, plus(2));
  await okay(picker).click();
  await expect(go).toHaveAttribute("data-from", plus(2));
  await go.click();
  await picker.getByRole("button", { name: t("calendar.reset"), exact: true }).click();
  await expect(picker).toHaveCount(0);
  await expect(go).toHaveAttribute("data-from", today);
  await expect(span("week")).toHaveAttribute("aria-pressed", "true");

  // The trips (customer's decision of 20.11.2026): one list — all, mine or the free ones are a
  // choice over it; the finished ones are switched on apart; the buttons of the trips stand at
  // the right, with those of the other tabs.
  await ok(page, "POST", `/c/${s.cmp}/deliveries`, {
    vehicle_card_id: closed.id,
    to: { kind: "location", location_id: other },
    planned_start: bangkokIso(1, "10:00"),
    planned_end: bangkokIso(1, "12:00"),
  });
  await page.goto(`${s.base}/rentals?tab=trips`);
  const trips = page.locator("table tbody tr");
  const which = (key: string) => page.getByRole("button", { name: t(`trips.kind_${key}`), exact: true });
  await expect(which("all")).toHaveAttribute("aria-pressed", "true");
  // «All» and «Mine»; no «Free» (customer's decisions of 14.12.2026).
  await expect(page.getByRole("group", { name: t("trips.kinds"), exact: true }).getByRole("button")).toHaveText(["all", "mine"].map((k) => t(`trips.kind_${k}`)));
  await expect(trips).toHaveCount(1);
  await expect(page.locator("section.card")).toHaveCount(1);
  await expect(page.locator(".section-actions").getByRole("link", { name: t("trips.new") })).toBeVisible();
  // The delivery services are kept in «Tariffs and services» (customer's decision of 14.12.2026).
  await expect(page.locator(".section-actions").getByRole("link")).toHaveCount(1);
  // The calendar of the list stands in the line of the buttons, at their left, as on the other
  // tabs of the section (customer's remark of 13.12.2026).
  const tripDays = (await page.getByRole("button", { name: t("period.choose"), exact: true }).boundingBox())!;
  const tripButtons = (await page.locator(".section-actions").boundingBox())!;
  expect(tripDays.x + tripDays.width).toBeLessThanOrEqual(tripButtons.x);
  expect(Math.abs(tripDays.y + tripDays.height / 2 - (tripButtons.y + tripButtons.height / 2))).toBeLessThan(12);
  // Nobody drives it yet: it is free and not mine.
  await which("mine").click();
  await expect(trips).toHaveCount(0);
  await which("all").click();
  // No tab «Free»: the trips without a driver are chosen from the heading of the column
  // «Driver». Nobody drives anything yet — there is nothing to choose from.
  await expect(page.locator("th[data-col=driver]").getByRole("button")).toHaveCount(0);
  // No switch «Finished»: the states are chosen from the heading of their column, and every
  // trip is shown until one is chosen (customer's decision of 14.12.2026).
  await expect(page.getByRole("switch")).toHaveCount(0);
  const dropped = (
    await ok(page, "POST", `/c/${s.cmp}/deliveries`, {
      vehicle_card_id: closed.id,
      to: { kind: "location", location_id: other },
      planned_start: bangkokIso(3, "10:00"),
      planned_end: bangkokIso(3, "12:00"),
    })
  ).delivery as { id: string; version: number };
  await ok(page, "POST", `/c/${s.cmp}/deliveries/${dropped.id}/cancel`, { expected_version: dropped.version, reason: "не нужна" });
  await page.reload();
  await expect(trips).toHaveCount(2);
  await page.locator("th[data-col=state]").getByRole("button").click();
  const tripStates = page.locator(".head-pop");
  await expect(tripStates.getByRole("checkbox")).toHaveCount(2);
  // The menu of the last column stays on the screen.
  const popAt = (await tripStates.boundingBox())!;
  expect(popAt.x + popAt.width).toBeLessThanOrEqual(1280);
  await tripStates.getByRole("checkbox", { name: t("trips.state_cancelled"), exact: true }).check();
  await expect(trips).toHaveCount(1);
  await expect(trips.first()).toContainText(t("trips.state_cancelled"));
  await tripStates.getByRole("checkbox", { name: t("trips.state_cancelled"), exact: true }).uncheck();
  await expect(trips).toHaveCount(2);
  await page.keyboard.press("Escape");
  // A trip got a driver: the heading of «Driver» offers «No driver» and the driver.
  const planned = ((await ok(page, "GET", `/c/${s.cmp}/deliveries`)).deliveries as { id: string; version: number; state: string }[]).find((d) => d.state === "planned")!;
  const myself = ((await ok(page, "GET", `/c/${s.cmp}/deliveries/drivers`)).drivers as { id: string; name: string }[])[0]!;
  await ok(page, "POST", `/c/${s.cmp}/deliveries/${planned.id}/assign`, { expected_version: planned.version, driver_id: myself.id });
  await page.reload();
  await page.locator("th[data-col=driver]").getByRole("button").click();
  const tripDrivers = page.locator(".head-pop");
  await expect(tripDrivers.getByRole("checkbox")).toHaveCount(2);
  await tripDrivers.getByRole("checkbox", { name: t("trips.no_driver"), exact: true }).check();
  await expect(trips).toHaveCount(1);
  await expect(trips.first()).toContainText(t("trips.no_driver"));
  await page.keyboard.press("Escape");
  await which("mine").click();
  await expect(trips).toHaveCount(1);
  await expect(trips.first()).toContainText(myself.name);
  // The inspections and the rentals of a vehicle: a list at the left, the chosen one at the
  // right, and no second title of the tab (customer's remark of 24.11.2026).
  await page.goto(`${s.base}/vehicles/${s.vehicle}?tab=inspections`);
  await expect(page.locator(".pick-list .pick-row").first()).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".pick-peek")).toContainText(t("inspections.damages"));
  await expect(page.getByRole("heading", { name: t("inspections.title"), exact: true })).toHaveCount(0);
  // What happened to the vehicle is one tab «History» with tabs under it (customer's decision of
  // 02.01.2027); the addresses of the former tabs lead into it.
  const tabOf = (key: string) => page.getByRole("tab", { name: t(key), exact: true });
  await expect(tabOf("vehicles.card_history")).toHaveAttribute("aria-selected", "true");
  await expect(tabOf("vehicles.history_inspections")).toHaveAttribute("aria-selected", "true");
  await expect(page.locator(".tabs-bar").first().getByRole("tab")).toHaveText(
    ["card_main", "card_service", "card_finance", "card_history", "card_settings"].map((key) => t(`vehicles.${key}`)),
  );
  await expect(page.locator(".tabs-bar").nth(1).getByRole("tab")).toHaveText(
    ["rentals", "moves", "inspections", "ownership", "changes"].map((key) => t(`vehicles.history_${key}`)),
  );
  await page.goto(`${s.base}/vehicles/${s.vehicle}?tab=rentals`);
  await expect(tabOf("vehicles.history_rentals")).toHaveAttribute("aria-selected", "true");
  await expect(page.locator(".pick-list .pick-row").first()).toHaveAttribute("aria-pressed", "true");
  // The small window of the chosen rental is itself the way to the rental: no link «Open» in
  // it, the list is the wider part, and a click opens the window of the rental (customer's
  // remark of 02.01.2027).
  const peek = page.locator(".pick-peek").getByRole("link", { name: t("vehicles.peek_open_rental"), exact: true });
  await expect(peek).toBeVisible();
  await expect(peek).not.toContainText(t("vehicles.peek_open_rental"));
  const listWide = await boxOf(page.locator(".pick-list"));
  const peekWide = await boxOf(page.locator(".pick-peek"));
  expect(listWide.width).toBeGreaterThan(peekWide.width + 100);
  // What is begun from a part of the history is a button at the right end of the line of its
  // tabs: here the vehicle is rented, so no new rental is offered; an inspection is.
  // A vehicle that is rented now is only booked (customer's decision of 02.01.2027).
  const subEnd = page.locator(".tabs-bar").nth(1).locator(".tabs-end");
  await expect(subEnd.getByRole("link")).toHaveText([t("rentals.side_booking")]);
  await peek.click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await tabOf("vehicles.history_inspections").click();
  await expect(subEnd.getByRole("link", { name: t("inspections.new"), exact: true })).toBeVisible();
  await expect(page.locator(".pick-list").getByRole("link", { name: t("inspections.new"), exact: true })).toHaveCount(0);
  await tabOf("vehicles.history_moves").click();
  await expect(subEnd.getByRole("button", { name: t("trips.new"), exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: t("vehicles.rentals"), exact: true })).toHaveCount(0);
  // The general settings: what the vehicle is used in with the readiness beside it, the
  // restriction and the odometer; the name is not repeated, the notes stand under the «i», and
  // the button names the unit it changes to (customer's remark of 24.11.2026).
  await page.goto(`${s.base}/vehicles/${honda.id}?tab=settings&part=general`);
  await expect(page.getByRole("heading", { name: new RegExp(`^${t("vehicles.restriction_title")}`) })).toBeVisible();
  await expect(page.getByRole("button", { name: t("vehicles.unit_change_to_mi"), exact: true })).toBeVisible();
  await expect(page.getByRole("main")).not.toContainText(t("vehicles.replacement_where"));
  await expect(page.getByRole("main")).not.toContainText(t("vehicles.restriction_hint"));
  // An own vehicle has nothing about an owner: the tab «Access» is not shown.
  await expect(page.getByRole("tab", { name: t("vehicles.settings_access"), exact: true })).toHaveCount(0);
  // The tariffs of a vehicle stand in its settings; what a tariff holds for this vehicle — its
  // prices, mileage and deposit — is changed there by the pencil (customer's remark of
  // 24.11.2026).
  await page.goto(`${s.base}/vehicles/${honda.id}?tab=settings&part=tariffs`);
  await expect(page.getByRole("tab", { name: t("vehicles.settings_tariffs"), exact: true })).toHaveAttribute("aria-selected", "true");
  const terms = page.locator("section.card", { has: page.locator("dl.facts") }).first();
  await expect(terms).toContainText("1000 THB");
  await expect(terms.locator("input")).toHaveCount(0);
  await terms.getByRole("button", { name: new RegExp(`^${t("common.edit")}: `) }).click();
  const editing = page.locator("section.card", { has: page.getByRole("button", { name: t("common.save"), exact: true }) });
  await editing.locator("input").first().fill("1500");
  await editing.getByLabel(new RegExp(`^${t("terms.deposit")}`)).fill("5000");
  await editing.getByRole("button", { name: t("common.save"), exact: true }).click();
  await expect(terms).toContainText("1500 THB");
  await expect(terms).toContainText("5000 THB");
  // The rentals and the bookings: a column of locations is narrowed from its heading, as in the
  // park — «Show all» first, then the locations to tick (customer's decision of 11.12.2026).
  await page.goto(`${s.base}/rentals?tab=rentals`);
  const listed = page.locator("table tbody tr");
  await expect(listed.first()).toBeVisible();
  // The order of the columns (customer's decisions of 11.12.2026): the status first; where it is
  // issued and when, where it is returned and when; the order stands before its amount.
  await expect(page.locator("table thead th")).toHaveText([
    new RegExp(t("rentals.number_column")),
    t("rentals.vehicle"),
    t("rentals.client"),
    t("rentals.issue_column"),
    t("rentals.start"),
    t("rentals.return_column"),
    t("rentals.end"),
    t("orders.order"),
    t("rentals.amount"),
    t("rentals.state"),
  ]);
  // The columns are the user's own (customer's decision of 12.12.2026): a column is hidden from
  // the button of the columns, a heading is dragged by its right edge for the width; both are
  // kept in the profile and stand after the page is opened again; «All» gives everything back.
  const ownHeads = page.locator("table thead th");
  const columnsButton = page.getByRole("button", { name: t("columns.title"), exact: true });
  await columnsButton.click();
  const columnsMenu = page.getByRole("group", { name: t("columns.title") });
  // The number and the vehicle are always shown, yet they are moved as the others are
  // (customer's remarks of 12.12.2026 and 18.12.2026).
  await expect(columnsMenu.getByLabel(t("rentals.vehicle"), { exact: true })).toBeDisabled();
  await expect(columnsMenu.getByLabel(t("rentals.number_column"), { exact: true })).toBeDisabled();
  await expect(columnsMenu.locator("label")).toHaveText([
    t("rentals.number_column"),
    t("rentals.vehicle"),
    t("rentals.client"),
    t("rentals.issue_column"),
    t("rentals.start"),
    t("rentals.return_column"),
    t("rentals.end"),
    t("orders.order"),
    t("rentals.amount"),
    t("rentals.state"),
  ]);
  const settingsKept = () => page.waitForResponse((r) => r.url().endsWith("/me") && r.request().method() === "PATCH" && r.ok());
  let keptNow = settingsKept();
  await columnsMenu.getByLabel(t("rentals.client"), { exact: true }).uncheck();
  await keptNow;
  await expect(ownHeads.filter({ visible: true })).toHaveCount(9);
  await expect(ownHeads.nth(2)).toBeHidden();
  await expect(listed.first().locator("td").nth(2)).toBeHidden();
  // The server lets in only the styles of the site itself (CSP): a sheet written on the fly is
  // thrown away there, as it was on 12.12.2026 — nothing was hidden or widened on the test
  // server while this scenario passed. The cells are marked instead; no sheet names the table.
  await expect(listed.first().locator("td").nth(2)).toHaveClass(/cols-off/);
  expect(await page.evaluate(() => [...document.querySelectorAll("style")].filter((one) => one.textContent?.includes("data-cols=")).length)).toBe(0);
  await page.keyboard.press("Escape");
  const startHead = ownHeads.nth(4);
  const startBox = (await startHead.boundingBox())!;
  keptNow = settingsKept();
  // The line between two headings is taken from either side: here from the side of the next one.
  await page.mouse.move(startBox.x + startBox.width + 3, startBox.y + startBox.height / 2);
  await page.mouse.down();
  // Only the two columns at the line change (customer's remark of 12.12.2026): what one gains,
  // the next one gives; every other column stays as wide as it was.
  const widthOf = async (index: number) => (await ownHeads.nth(index).boundingBox())!.width;
  const [vehicleWas, issueWas, backWas, endWas] = [await widthOf(1), await widthOf(3), await widthOf(5), await widthOf(6)];
  await page.mouse.move(startBox.x + startBox.width + 33, startBox.y + startBox.height / 2, { steps: 4 });
  await page.mouse.up();
  await keptNow;
  expect(Math.abs((await startHead.boundingBox())!.width - startBox.width - 30)).toBeLessThan(3);
  expect(Math.abs((await widthOf(5)) - backWas + 30)).toBeLessThan(3);
  expect(Math.abs((await widthOf(1)) - vehicleWas)).toBeLessThan(3);
  expect(Math.abs((await widthOf(3)) - issueWas)).toBeLessThan(3);
  expect(Math.abs((await widthOf(6)) - endWas)).toBeLessThan(3);
  // And made narrower again, from its own side.
  const widened = (await startHead.boundingBox())!;
  keptNow = settingsKept();
  await page.mouse.move(widened.x + widened.width - 3, widened.y + widened.height / 2);
  await page.mouse.down();
  await page.mouse.move(widened.x + widened.width - 13, widened.y + widened.height / 2, { steps: 4 });
  await page.mouse.up();
  await keptNow;
  expect(Math.abs((await startHead.boundingBox())!.width - startBox.width - 20)).toBeLessThan(3);
  expect(Math.abs((await widthOf(1)) - vehicleWas)).toBeLessThan(3);
  await page.reload();
  await expect(listed.first()).toBeVisible();
  await expect(ownHeads.filter({ visible: true })).toHaveCount(9);
  expect(Math.abs((await ownHeads.nth(4).boundingBox())!.width - startBox.width - 20)).toBeLessThan(3);
  // The order: a column is carried by its three bars — by the pointer or by the arrows of the
  // keyboard; the cells of the rows follow their headings.
  await columnsButton.click();
  const grip = (column: string) => columnsMenu.getByRole("button", { name: t("columns.move", { column }), exact: true });
  keptNow = settingsKept();
  await grip(t("rentals.start")).focus();
  await page.keyboard.press("ArrowUp");
  await keptNow;
  const shownHeads = ownHeads.filter({ visible: true });
  await expect(shownHeads.nth(2)).toHaveText(t("rentals.start"));
  await expect(shownHeads.nth(3)).toHaveText(t("rentals.issue_column"));
  // The year of the start: the booking of the scenario may begin after the New Year.
  await expect(listed.first().locator("td:visible").nth(2)).toContainText(/20\d\d/);
  const amountGrip = (await grip(t("rentals.amount")).boundingBox())!;
  const firstLine = (await columnsMenu.locator(".cols-item").nth(1).boundingBox())!;
  keptNow = settingsKept();
  await page.mouse.move(amountGrip.x + amountGrip.width / 2, amountGrip.y + amountGrip.height / 2);
  await page.mouse.down();
  await page.mouse.move(amountGrip.x + amountGrip.width / 2, firstLine.y + firstLine.height / 2, { steps: 6 });
  await page.mouse.up();
  await keptNow;
  await expect(columnsMenu.locator("label").nth(1)).toHaveText(t("rentals.amount"));
  // The number is carried too: down a line and back (customer's remark of 18.12.2026).
  keptNow = settingsKept();
  await grip(t("rentals.number_column")).focus();
  await page.keyboard.press("ArrowDown");
  await keptNow;
  await expect(shownHeads.nth(0)).toHaveText(t("rentals.amount"));
  await expect(shownHeads.nth(1)).toHaveText(t("rentals.number_column"));
  await expect(listed.first().locator("td:visible").nth(1)).toContainText(/№ \d+/);
  keptNow = settingsKept();
  await page.keyboard.press("ArrowUp");
  await keptNow;
  await expect(shownHeads.nth(0)).toHaveText(t("rentals.number_column"));
  // The vehicle gives its place up as any other column does.
  await expect(shownHeads.nth(1)).toHaveText(t("rentals.amount"));
  await expect(shownHeads.nth(2)).toHaveText(t("rentals.vehicle"));
  await page.reload();
  await expect(listed.first()).toBeVisible();
  await expect(shownHeads.nth(1)).toHaveText(t("rentals.amount"));
  await expect(shownHeads.nth(3)).toHaveText(t("rentals.start"));
  // The gear belongs to the table: it stands in the right top corner of the block the table is
  // drawn in, not in the line of the filters (customer's decision of 13.12.2026).
  await expect(page.locator(".tabs-bar").getByRole("button", { name: t("columns.title"), exact: true })).toHaveCount(0);
  const gearBox = (await page.locator(".card > .cols-menu").boundingBox())!;
  const gearCard = (await page.locator(".card:has(> .cols-menu)").boundingBox())!;
  const gearHead = (await page.locator(".card:has(> .cols-menu) thead").boundingBox())!;
  expect(gearCard.x + gearCard.width - (gearBox.x + gearBox.width)).toBeLessThan(6);
  expect(gearBox.y - gearCard.y).toBeLessThan(6);
  expect(gearBox.y + gearBox.height).toBeLessThanOrEqual(gearHead.y + 1);
  // The search of the section stands on every tab of the section, in the same place
  // (customer's decision of 13.12.2026).
  for (const tabKey of ["park", "schedule", "services", "catalog"]) {
    await page.goto(`${s.base}/rentals?tab=${tabKey}`);
    await expect(page.locator(".tabs-bar").first().getByRole("searchbox", { name: t("search.section_placeholder") })).toBeVisible();
    if (tabKey === "park") await expect(page.locator(".card > .cols-menu")).toBeVisible();
  }
  await page.goto(`${s.base}/rentals?tab=rentals`);
  await expect(listed.first()).toBeVisible();
  await columnsButton.click();
  keptNow = settingsKept();
  await columnsMenu.getByRole("button", { name: t("vehicles.filter_reset"), exact: true }).click();
  await keptNow;
  await expect(ownHeads.filter({ visible: true })).toHaveCount(10);
  await page.keyboard.press("Escape");
  await expect(ownHeads.nth(2)).toHaveText(t("rentals.client"));
  await expect(ownHeads.nth(8)).toHaveText(t("rentals.amount"));
  // The state stands in a column of its own, as that of a trip, and is pressed to open the
  // record; no dot before the number (customer's decision of 19.12.2026).
  await expect(listed.first().locator(".state-dot")).toHaveCount(0);
  await expect(page.locator("thead th").last()).toHaveText(t("rentals.state"));
  // The heading of the state, pressed, narrows the list by the states of its rows; so do those
  // of the vehicle and of the client (customer's decision of 19.12.2026).
  const stateHead = page.locator("thead th").last();
  const before = await listed.count();
  await stateHead.getByRole("button").click();
  await stateHead.getByLabel(t("rentals.state_active"), { exact: true }).check();
  await expect(listed).toHaveCount(1);
  await expect(listed.first().locator("td.state-col")).toHaveText(t("rentals.state_active"));
  // The choice is kept for the user: the list opened again is narrowed as it was (customer's
  // decision of 19.12.2026).
  await page.keyboard.press("Escape");
  await page.reload();
  await expect(listed).toHaveCount(1);
  await stateHead.getByRole("button").click();
  await stateHead.getByRole("button", { name: t("vehicles.filter_reset"), exact: true }).click();
  await page.keyboard.press("Escape");
  await expect(listed).toHaveCount(before);
  // The headings of the start and of the end order the list: the earliest first, pressed again —
  // the latest first; the number takes the order back (customer's decision of 19.12.2026).
  const startSort = page.locator('thead th[data-col="start"]');
  await expect(listed.first().locator(".number-cell")).toHaveText("№ 2");
  await startSort.getByRole("button").click();
  await expect(startSort).toHaveAttribute("aria-sort", "ascending");
  // The arrow stands only at the column the list is ordered by (customer's decision of 20.12.2026).
  await expect(page.locator("thead .number-sort .sort-arrow")).toHaveCount(1);
  await expect(startSort.locator(".sort-arrow")).toHaveCount(1);
  await expect(listed.first().locator(".number-cell")).toHaveText("№ 1");
  await startSort.getByRole("button").click();
  await expect(listed.first().locator(".number-cell")).toHaveText("№ 2");
  await page.locator('thead th[data-col="end"]').getByRole("button").click();
  await expect(page.locator('thead th[data-col="end"]')).toHaveAttribute("aria-sort", "ascending");
  await page.locator("thead .number-col").getByRole("button").click();
  await expect(listed.first().locator(".number-cell")).toHaveText("№ 2");
  // Two vehicles — a choice; one client — nothing to choose from, the heading is plain.
  await expect(page.locator("thead th", { hasText: t("rentals.vehicle") }).first().getByRole("button")).toBeVisible();
  await expect(page.locator("thead th", { hasText: t("rentals.client") }).first().getByRole("button")).toHaveCount(0);
  // Pressed, the state shows what may be done with the record; a line opens its window at the
  // action (customer's decision of 19.12.2026). A booking: to a rental, change, cancel.
  const bookedRow = listed.filter({ has: page.locator("td.state-col", { hasText: t("rentals.state_booked") }) }).first();
  await bookedRow.locator("td.state-col button").click();
  const stateItems = bookedRow.getByRole("menuitem");
  await expect(stateItems).toHaveText([t("bookings.to_rental"), t("bookings.action_edit"), t("bookings.action_cancel")]);
  await stateItems.nth(2).click();
  const cancelWindow = page.getByRole("dialog");
  await expect(cancelWindow.locator(".page-head h2")).toContainText("№");
  await expect(cancelWindow.getByLabel(t("bookings.cancel_reason"))).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  // An active rental: the return and the extension.
  const activeRow = listed.filter({ has: page.locator("td.state-col", { hasText: t("rentals.state_active") }) }).first();
  await activeRow.locator("td.state-col button").click();
  await expect(activeRow.getByRole("menuitem")).toHaveText([t("rentals.accept_return"), t("rentals.menu_extend")]);
  await activeRow.getByRole("menuitem").first().click();
  await expect(page.getByRole("dialog").locator("#rental-act-return")).toBeInViewport();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  // The arrow of the heading of the number stands right beside its word (customer's remark of
  // 12.12.2026) — after it: the word begins where the numbers do (remark of 19.12.2026).
  const numberArrow = (await page.locator("thead .number-col .number-sort .sort-arrow").boundingBox())!;
  const numberWord = (await page.locator("thead .number-col .number-sort span").boundingBox())!;
  expect(numberArrow.x - (numberWord.x + numberWord.width)).toBeLessThan(6);
  await expect(listed.first().locator(".number-cell")).toContainText(/№ \d+/);
  const firstNumber = (await listed.first().locator(".number-cell").boundingBox())!;
  expect(Math.abs(firstNumber.x - numberWord.x)).toBeLessThan(2);
  // The number opens the rental in a window over the list, in the frame of the window of a trip:
  // the state beside the title, the history under its sign with the way back, the title and the
  // tab standing still (customer's decision of 18.12.2026). The vehicle is not a link.
  await expect(listed.first().locator("td").nth(1).getByRole("link")).toHaveCount(0);
  const listUrl = page.url();
  await listed.first().locator(".number-cell > a").click();
  const rentalWindow = page.getByRole("dialog");
  await expect(rentalWindow.locator(".page-head h2")).toContainText("№");
  await expect(rentalWindow.locator(".page-head .badge")).toBeVisible();
  await expect(rentalWindow.locator(".tabs button")).toHaveCount(1);
  await expect(rentalWindow.locator(".rental-window .card").first()).toBeVisible();
  await expect(rentalWindow.locator(".page-head .head-tags .tag-add")).toBeVisible();
  await expect(rentalWindow.locator(".rental-window .tags-line")).toHaveCount(0);
  expect(page.url()).toBe(listUrl);
  await rentalWindow.locator(".page-head").getByRole("button", { name: t("rentals.history"), exact: true }).click();
  await expect(rentalWindow.locator(".tabs button")).toHaveText([t("rentals.history")]);
  await expect(rentalWindow.locator(".trip-journal tbody tr").first()).toBeVisible();
  await rentalWindow.locator(".page-head").getByRole("button", { name: t("rentals.back_to_card"), exact: true }).click();
  await expect(rentalWindow.locator(".rental-window")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(rentalWindow).toHaveCount(0);
  // The profile has no choice between a window and a page any more (customer's decision of
  // 01.01.2027): a window on a computer, a page on a phone.
  await page.goto("/profile");
  await expect(page.getByRole("main")).toBeVisible();
  await expect(page.getByTestId("cards-open")).toHaveCount(0);
  await page.goto(listUrl);
  await expect(listed.first()).toBeVisible();
  // The order is a plain column: its word begins where its numbers begin.
  const orderWord = (await page.locator("thead th", { hasText: t("orders.order") }).last().boundingBox())!;
  const orderNumber = (await listed.first().locator("td:not(.number-col)").getByRole("link", { name: /^№/ }).boundingBox())!;
  expect(Math.abs(orderWord.x + 8 - orderNumber.x)).toBeLessThan(2);
  // An empty value is an empty cell, without a dash (customer's decision of 19.12.2026).
  await expect(listed.first()).not.toContainText("—");
  const everything = await listed.count();
  await page.locator("thead").getByRole("button", { name: t("rentals.issue_column"), exact: true }).click();
  const placePop = page.locator(".head-pop");
  await expect(placePop.getByRole("button", { name: t("vehicles.filter_reset"), exact: true })).toHaveAttribute("aria-pressed", "true");
  await placePop.getByRole("checkbox", { name: "Пхукет", exact: true }).check();
  const atFirst = await listed.count();
  await placePop.getByRole("checkbox", { name: "Пхукет", exact: true }).uncheck();
  await placePop.getByRole("checkbox", { name: "Чалонг", exact: true }).check();
  expect(atFirst + (await listed.count())).toBe(everything);
  // With nothing found the headings stay, and «Show all» takes the choice off.
  await expect(page.locator("thead").getByRole("button", { name: t("rentals.return_column"), exact: true })).toBeVisible();
  await placePop.getByRole("button", { name: t("vehicles.filter_reset"), exact: true }).click();
  await expect(listed).toHaveCount(everything);
  await page.keyboard.press("Escape");
  // With an empty table the list of a heading opens whole, over the page: it is not cut by
  // the frame of the table (customer's remark of 11.12.2026).
  const sectionSearch = page.getByRole("searchbox", { name: t("search.section_placeholder"), exact: true });
  await sectionSearch.fill("нет такого");
  await sectionSearch.press("Enter");
  await expect(listed).toHaveCount(0);
  await page.locator("thead").getByRole("button", { name: t("rentals.issue_column"), exact: true }).click();
  await placePop.getByRole("checkbox", { name: "Чалонг", exact: true }).check();
  await placePop.getByRole("button", { name: t("vehicles.filter_reset"), exact: true }).click();
  await page.keyboard.press("Escape");
  // The cards of one vehicle in the company: no doubles, the archive, the merge.
  await ownershipScenario(page, s, email);
});

// Customer's remark of 31.12.2026: the colour, the fuel, the year, the drive, the gearbox and the
// VIN are columns of the garage, put on among the columns; the first five are narrowed by ticks,
// as the make with the model.
test("the characteristics of a vehicle are columns of the garage, narrowed by ticks", async ({ page }) => {
  await waitForServer(page);
  await registerUser(page, uniqueEmail("specs"), "Анна", "Петрова");
  const s = await createCompany(page);
  const add = (name: string, more: Record<string, unknown>) =>
    ok(page, "POST", `/c/${s.cmp}/vehicles`, { name, location_id: s.location, odometer_unit: "km", vehicle_type: "passenger_car", ...more });
  await add("Spec Yaris", { color: "Белый", fuel_type: "petrol", year: 2022, drive: "fwd", transmission: "automatic", vin: "MR2K29F30N1234567" });
  await add("Spec Hilux", { color: "Чёрный", fuel_type: "diesel", year: 2019, drive: "awd", transmission: "manual" });
  await page.goto(`${s.base}/vehicles`);
  const rows = page.locator("table tbody tr");
  const names = ["vehicles.color", "vehicles.fuel_type", "vehicles.year", "vehicles.drive", "vehicles.transmission", "vehicles.vin"].map((key) => t(key));
  const heads = page.locator("table thead th");
  // Not shown until they are put on.
  for (const name of names) await expect(heads.filter({ hasText: name })).toBeHidden();
  await page.getByRole("button", { name: t("columns.title"), exact: true }).click();
  const menu = page.getByRole("group", { name: t("columns.title") });
  for (const name of names) await menu.getByLabel(name, { exact: true }).check();
  await page.keyboard.press("Escape");
  const yaris = rows.filter({ hasText: "Spec Yaris" });
  for (const text of ["Белый", t("vehicles.fuel.petrol"), "2022", t("vehicles.drives.fwd"), t("vehicles.gearbox.automatic"), "MR2K29F30N1234567"])
    await expect(yaris).toContainText(text);
  // The fuel is narrowed by ticks, with «Show all» first; the VIN is a column only.
  await page.locator("thead").getByRole("button", { name: t("vehicles.fuel_type"), exact: true }).click();
  const pop = page.locator(".head-pop");
  await pop.getByRole("checkbox", { name: t("vehicles.fuel.diesel"), exact: true }).check();
  await expect(rows.filter({ hasText: "Spec Hilux" })).toHaveCount(1);
  await expect(yaris).toHaveCount(0);
  await pop.getByRole("button", { name: t("vehicles.filter_reset"), exact: true }).click();
  await page.keyboard.press("Escape");
  await expect(yaris).toHaveCount(1);
  await page.locator("thead").getByRole("button", { name: t("vehicles.year"), exact: true }).click();
  await pop.getByRole("checkbox", { name: "2022", exact: true }).check();
  await expect(rows.filter({ hasText: "Spec Hilux" })).toHaveCount(0);
  await expect(page.locator("thead").getByRole("button", { name: t("vehicles.vin"), exact: true })).toHaveCount(0);
});
