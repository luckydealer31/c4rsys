import { expect, test } from "@playwright/test";

import { violations } from "../lib/a11y";
import { bangkok, bangkokIso, createCompany, ok, registerUser, uniqueEmail, waitForServer } from "../lib/api";
import { t } from "../lib/i18n";

// Customer's decision of 26.12.2026 (ТЗ § 21.8): an application has a dashboard of its own while
// it is on; on top of each — what is there now, under it the figures of a period. The rental of
// today and the tyre fitting of today; the vehicles are called in the section, not here.
test("each application has its dashboard with what is there now", async ({ page }) => {
  await waitForServer(page);
  await registerUser(page, uniqueEmail("dashboards"), "Анна", "Петрова");
  const s = await createCompany(page);
  const c = `/c/${s.cmp}`;
  const car = async (name: string) =>
    ((await ok(page, "POST", `${c}/vehicles`, { name, location_id: s.location, odometer_unit: "km" })).vehicle as { id: string }).id;
  const issued = async (vehicle: string, end: string) => {
    await ok(page, "PUT", `${c}/tariffs/${s.tariff}/vehicles/${vehicle}`, { rates: [{ from: 1, rate: "1000" }], mileage: { mode: "unlimited" }, deposit: { required: false } });
    const body = {
      vehicle_card_id: vehicle,
      client_id: s.client,
      tariff_id: s.tariff,
      issue_location_id: s.location,
      actual_start: bangkokIso(-3, "10:00"),
      planned_end: end,
      odometer: "10000",
      fuel: "8",
    };
    await ok(page, "POST", `${c}/rentals/issue`, body);
  };
  await ok(page, "POST", `${c}/bookings`, {
    vehicle_card_id: s.vehicle,
    client_id: s.client,
    issue_location_id: s.location,
    planned_start: bangkokIso(0, "23:59"),
    planned_end: bangkokIso(7, "23:59"),
    place_kind: "other",
    place_note: "Отель «Марина»",
  });
  await issued(await car("Honda Jazz"), bangkokIso(0, "23:58"));
  await issued(await car("Mazda 2"), bangkokIso(-1, "10:00"));
  await car("Nissan Almera");

  // Only the rental is on: neither the service nor the tyre fitting nor the warehouse is named.
  await page.goto(`${c}/dashboards`);
  // The days of a dashboard are chosen in the one control of every list — the calendar alone,
  // then the chosen day beside it — and not in two fields (customer's remark of 30.12.2026).
  // The filters of the overview (customer's remarks of 30.12.2026): the location; the application
  // by itself, without the location written again; no choice of one vehicle; the time zone is
  // chosen from a list and not typed.
  const filters = page.locator(".report-filters");
  const app = filters.getByLabel(t("reports.app"));
  await expect(app.locator("option").first()).toHaveText(t("reports.all_apps"));
  for (const name of await app.locator("option").allTextContents()) expect(name).not.toContain("·");
  await expect(filters.getByLabel(t("reports.vehicle"))).toHaveCount(0);
  await expect(filters.locator("input")).toHaveCount(0);
  await expect(filters.locator("select")).toHaveCount(2);
  // No names are written over the choices; the calendar is as high as they are.
  await expect(filters.getByText(t("reports.location"), { exact: true })).not.toBeInViewport();
  await expect(filters.getByLabel(t("reports.location")).locator("option").first()).toHaveText(t("reports.all_locations"));
  expect((await filters.getByLabel(t("reports.location")).boundingBox())!.width).toBeLessThanOrEqual(221);
  // Another application: the blocks of the rental are not shown; back — they are.
  await expect(page.getByText(t("reports.metric_rental_active"), { exact: true })).toBeVisible();
  await app.selectOption("rental");
  await expect(page.getByText(t("reports.metric_rental_active"), { exact: true })).toBeVisible();
  await app.selectOption("");
  // The days are chosen as in the schedule of the rental (customer's decision of 30.12.2026):
  // «Day», «Week», «Month», the date with the arrows, the calendar. Nothing chosen — no span is
  // pressed, no arrows: the usual period.
  const days = filters.getByRole("button", { name: t("schedule.go_to"), exact: true });
  const spanOf = (s: string) => filters.getByRole("button", { name: t(`schedule.span_${s}`), exact: true });
  const turn = (to: string) => filters.getByRole("button", { name: t(`schedule.${to}`), exact: true });
  const shiftDay = (value: string, by: number) => new Date(new Date(`${value}T00:00:00Z`).getTime() + by * 86_400_000).toISOString().slice(0, 10);
  // A dashboard opens with today: «Day» is pressed (customer's decision of 31.12.2026). The days
  // stand first in the line, in a place of one width: the choices after them do not jump.
  await expect(spanOf("day")).toHaveAttribute("aria-pressed", "true");
  const today = (await days.getAttribute("data-from"))!;
  expect(today).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  await expect(days).toHaveAttribute("data-to", today);
  const placeAt = async () => (await filters.getByLabel(t("reports.location")).boundingBox())!.x;
  const placeX = await placeAt();
  expect((await filters.locator(".span-control").boundingBox())!.x).toBeLessThan(placeX);
  await turn("forward").click();
  await expect(days).toHaveAttribute("data-from", shiftDay(today, 1));
  await turn("back").click();
  // A week has its day in the middle and is turned by seven days.
  await spanOf("week").click();
  await expect(days).toHaveAttribute("data-from", shiftDay(today, -3));
  await expect(days).toHaveAttribute("data-to", shiftDay(today, 3));
  expect(await placeAt()).toBe(placeX);
  await turn("back").click();
  await expect(days).toHaveAttribute("data-from", shiftDay(today, -10));
  await expect(page.getByText(t("reports.applied", { start: shiftDay(today, -10), end: shiftDay(today, -4), zone: "" }).split(",")[0])).toBeVisible();
  // A month is its calendar month, named.
  await spanOf("month").click();
  expect((await days.getAttribute("data-from"))!.slice(8)).toBe("01");
  await expect(days).not.toContainText("–");
  // The calendar: as high as the choices; «Reset» brings the usual period back.
  const [placeBox2, daysBox] = [(await filters.getByLabel(t("reports.location")).boundingBox())!, (await filters.locator(".schedule-nav").boundingBox())!];
  expect(Math.abs(placeBox2.height - daysBox.height)).toBeLessThan(2);
  await days.click();
  const daysWindow = page.getByRole("dialog", { name: t("schedule.go_to") });
  expect((await daysWindow.boundingBox())!.x).toBeGreaterThanOrEqual(0);
  await daysWindow.getByRole("button", { name: t("calendar.reset"), exact: true }).click();
  await expect(days).toHaveAttribute("data-from", today);
  await expect(spanOf("day")).toHaveAttribute("aria-pressed", "true");
  expect(await placeAt()).toBe(placeX);
  const dashboards = page.getByTestId("sub-bar").getByRole("group", { name: t("nav.dashboards"), exact: true }).getByRole("button");
  const named = (...codes: string[]) => codes.map((code) => t(`reports.dashboard_${code}`));
  await expect(dashboards).toHaveText(named("overview", "rental", "finance", "personal"));
  await dashboards.filter({ hasText: t("reports.dashboard_rental") }).click();
  await expect(page).toHaveURL(/dashboards\?tab=rental$/);

  const column = (state: string) => page.locator(`.board-column[data-state=${state}]`);
  const titles = page.locator(".board-column h3 span:first-child");
  await expect(titles).toHaveText(["issue", "back", "overdue", "free"].map((key) => t(`reports.board_${key}`)));
  // The board of what is there now stands first, with no name written over it; under it — the
  // name of the figures, then their days and choices (customer's decision of 31.12.2026).
  await expect(page.getByText(t("reports.rental_now"), { exact: true })).not.toBeInViewport();
  const boardBox = (await page.locator(".board-column").first().boundingBox())!;
  const figuresY = (await page.getByRole("heading", { name: t("reports.service_figures"), exact: true }).boundingBox())!.y;
  const filtersY = (await page.locator(".report-filters").boundingBox())!.y;
  expect(boardBox.y).toBeLessThan(figuresY);
  expect(figuresY).toBeLessThan(filtersY);
  await expect(column("issue").locator(".board-card")).toContainText(["Toyota Yaris"]);
  await expect(column("issue")).toContainText("Иван Петров");
  await expect(column("issue")).toContainText(t("reports.board_for", { time: t("service.days", { count: 7 }) }));
  await expect(column("issue")).toContainText(t("reports.board_delivery"));
  await expect(column("back").locator(".board-card")).toContainText(["Honda Jazz"]);
  await expect(column("late").locator(".board-card")).toContainText(["Mazda 2"]);
  await expect(column("late").locator(".badge.danger")).toHaveCount(1);
  await expect(column("free").locator(".board-card")).toContainText(["Nissan Almera"]);
  await expect(page.getByRole("heading", { name: t("reports.service_figures"), exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: t("reports.metric_rental_started"), exact: true })).toBeVisible();
  expect(await violations(page)).toEqual([]);

  // The search of the section narrows the board; a card opens its rental in a window over it.
  const field = page.getByRole("searchbox", { name: t("search.section_placeholder"), exact: true });
  const search = async (words: string) => {
    await field.fill(words);
    await field.press("Enter");
  };
  await search("mazda");
  await expect(page.locator(".board-card")).toHaveCount(1);
  await column("late").locator(".board-card").click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("Mazda 2");
  // The term is moved there: the vehicle is late no more, and the board knows it at once.
  const extend = dialog.locator("#rental-act-extend");
  await extend.getByLabel(t("changes.new_planned_end")).fill(bangkok(3, "10:00"));
  await extend.getByLabel(t("changes.consent_comment")).fill("по телефону");
  await extend.getByLabel(t("changes.client_consent")).check();
  await extend.getByRole("button", { name: t("changes.change_planned_end"), exact: true }).click();
  await expect(column("late").locator(".board-card")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await search("");
  await expect(page.locator(".board-card")).toHaveCount(3);

  // The tyre fitting is switched on: its dashboard comes by itself.
  await ok(page, "POST", `${c}/modules/tyres/connect`, { locations: [s.location] });
  await ok(page, "POST", `${c}/tyres/starter`, { language: "ru" });
  type Entry = { id: string; name: string };
  const catalog = (await ok(page, "GET", `${c}/tyres/catalog`)) as unknown as { works: Entry[]; vehicle_types: Entry[] };
  const complex = catalog.works.find((w) => w.name.startsWith("Комплекс"))!.id;
  const type = catalog.vehicle_types[0]!.id;
  await ok(page, "PUT", `${c}/tyres/prices`, {
    work_id: complex,
    location_id: null,
    cells: [{ vehicle_type_id: type, radius: "16", price: "1000", was: null }],
  });
  type Visit = { id: string; version: number };
  const visit = async (plate: string, phone: string, more: Record<string, unknown> = {}) =>
    (
      await ok(page, "POST", `${c}/tyres/visits`, {
        location_id: s.location,
        vehicle: { make_other: "Honda", model_other: "City", plate },
        client: { kind: "person", first_name: "Сомчай", last_name: plate, contacts: [{ kind: "phone", value: phone }] },
        vehicle_type_id: type,
        radius: "16",
        works: [{ work_id: complex }],
        ...more,
      })
    ).visit as Visit;
  const step = async (v: Visit, name: string, body: Record<string, unknown> = {}) =>
    (await ok(page, "POST", `${c}/tyres/visits/${v.id}/${name}`, { expected_version: v.version, ...body })).visit as Visit;
  const { me } = (await ok(page, "GET", `${c}/tyres/executors`)) as unknown as { me: string };
  await step(await step(await visit("AA 1", "+66810000001"), "start"), "finish", { executor_ids: [me] });
  await step(await visit("AA 2", "+66810000002"), "start");
  await visit("AA 3", "+66810000003");
  await visit("AA 4", "+66810000004", { planned_start: bangkokIso(0, "23:58"), planned_end: bangkokIso(0, "23:59") });

  await page.goto(`${c}/dashboards?tab=tyres`);
  await expect(dashboards).toHaveText(named("overview", "rental", "tyres", "finance", "personal"));
  await expect(titles).toHaveText([t("reports.board_planned_today"), t("tyres.state_waiting"), t("tyres.state_in_progress"), t("reports.board_done_today")]);
  for (const [state, plate] of [["planned", "AA 4"], ["waiting", "AA 3"], ["in_progress", "AA 2"], ["done", "AA 1"]] as const)
    await expect(column(state).locator(".board-card")).toContainText([plate]);
  await expect(column("waiting")).toContainText(t("tyres.next"));
  await expect(column("done")).toContainText(t("reports.board_unpaid"));
  // It shows and does nothing: the buttons are in the section.
  await expect(page.locator(".vehicle-board").getByRole("button")).toHaveCount(0);
  const figure = (code: string) => page.locator(".card", { has: page.getByRole("heading", { name: t(`reports.metric_tyres_${code}`), exact: true }) });
  await expect(figure("served")).toContainText(`${t("reports.part_from_queue")}: 1`);
  await expect(figure("charges")).toContainText("1000.00 THB");
  await expect(figure("by_executor")).toContainText("Анна Петрова");
  expect(await violations(page)).toEqual([]);

  // On a phone the columns stand one under another, nothing goes past the edge.
  await page.setViewportSize({ width: 390, height: 844 });
  for (const tab of ["rental", "tyres"]) {
    await page.goto(`${c}/dashboards?tab=${tab}`);
    await expect(page.locator(".board-card").first()).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
  }
});
