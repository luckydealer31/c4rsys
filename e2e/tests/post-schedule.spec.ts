import { expect, test, type Locator, type Page } from "@playwright/test";

import { violations } from "../lib/a11y";
import { bangkok, bangkokIso, createCompany, ok, registerUser, uniqueEmail, waitForServer } from "../lib/api";
import { t } from "../lib/i18n";

// Customer's decision of 25.12.2026: the schedule of the posts of a service — a day by the hours,
// a week by the days; a planned record is dragged to another time and post and saved in its
// window; a late work meets the next record of its post (§ 16.2.4).

async function middle(place: Locator) {
  await place.scrollIntoViewIfNeeded();
  const box = (await place.boundingBox())!;
  return { x: box.x + box.width / 2, y: box.y + box.height / 2, width: box.width, left: box.x };
}

async function drag(page: Page, from: Locator, to: { x: number; y: number }) {
  const at = await middle(from);
  await page.mouse.move(at.x, at.y);
  await page.mouse.down();
  await page.mouse.move((at.x + to.x) / 2, (at.y + to.y) / 2, { steps: 4 });
  await page.mouse.move(to.x, to.y, { steps: 4 });
}

test("the vehicles are planned on the schedule of the posts", async ({ page }) => {
  await waitForServer(page);
  await registerUser(page, uniqueEmail("post-schedule"), "Анна", "Петрова");
  const s = await createCompany(page);
  const c = `/c/${s.cmp}`;
  await ok(page, "POST", `${c}/modules/service/connect`, { locations: [s.location] });
  const newPost = async (name: string) =>
    ((await ok(page, "POST", `${c}/service/posts`, { location_id: s.location, name })).post as { id: string }).id;
  const [lift, pit] = [await newPost("Подъёмник 1"), await newPost("Яма")];
  const work = (
    (await ok(page, "POST", `${c}/service/works`, { name: "Замена масла", pricing: "fixed", price: "500" })).work as { id: string }
  ).id;
  const operation = async (reason: string, body: Record<string, unknown>) =>
    (
      await ok(page, "POST", `${c}/service/operations`, {
        vehicle_card_id: s.vehicle,
        location_id: s.location,
        client_id: s.client,
        reason,
        work_ids: [work],
        ...body,
      })
    ).operation as { id: string; version: number; number: number };
  // Tomorrow: one record on the lift at 10:00–12:00, one with no time.
  const planned = await operation("Плановое ТО", {
    post_id: lift,
    planned_start: bangkokIso(1, "10:00"),
    planned_end: bangkokIso(1, "12:00"),
  });
  const untimed = await operation("Стук справа", {});

  // The schedule is a tab of its own, as in «Rental» (customer's decision of 25.12.2026): in the
  // line under the tabs the span, the calendar and what the colours mean, one after another.
  await page.goto(`${s.base}/service`);
  await page.locator(".tabs-bar").first().getByRole("tab", { name: t("service.tab_zones"), exact: true }).click();
  await expect(page).toHaveURL(/tab=zones/);
  const bar = page.getByTestId("sub-bar");
  const left = async (part: string) => (await bar.locator(part).boundingBox())!.x;
  expect(await left(".segmented")).toBeLessThan(await left(".schedule-nav"));
  expect(await left(".schedule-nav")).toBeLessThan(await left(".schedule-legend"));
  await expect(bar.locator(".schedule-legend > span")).toHaveText(
    ["planned", "accepted", "in_progress", "works_done"].map((state) => t(`service.mark_${state}`)),
  );
  const track = (post: string) => page.locator(`.post-track[data-post-track="${post}"]`);
  await expect(page.locator(".post-row[role=group] .schedule-name")).toHaveText(["Подъёмник 1", "Яма", t("service.general_zone")]);
  await expect(page.locator(".post-now").first()).toBeAttached();
  await page.getByRole("button", { name: t("schedule.forward"), exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`day=${bangkok(1, "00:00").slice(0, 10)}`));
  const record = page.locator(".post-record");
  await expect(track(lift).locator(".post-record")).toHaveCount(1);
  await expect(record).toContainText("10:00–12:00");
  await expect(record).toContainText("Петров");
  await expect(page.locator(".post-now")).toHaveCount(0);
  expect(await violations(page)).toEqual([]);

  // Dragged two hours later onto the other post: the window has the new time, and nothing is
  // changed until it is saved there.
  const hour = (await middle(track(lift))).width / 24;
  const grabbed = await middle(record);
  await drag(page, record, { x: grabbed.x + 2 * hour, y: (await middle(track(pit))).y });
  await expect(page.locator(".post-ghost")).toHaveText("12:00–14:00");
  await page.mouse.up();
  const window = page.getByRole("dialog");
  await expect(window.getByText(t("service.schedule_check"))).toBeVisible();
  await expect(window.getByRole("combobox", { name: t("service.post"), exact: true })).toHaveValue(pit);
  await page.keyboard.press("Escape");
  await expect(window).toHaveCount(0);
  await expect(track(lift).locator(".post-record")).toHaveCount(1);
  await drag(page, record, { x: grabbed.x + 2 * hour, y: (await middle(track(pit))).y });
  await page.mouse.up();
  await window.getByRole("button", { name: t("common.save"), exact: true }).click();
  await expect(window).toHaveCount(0);
  await expect(track(pit).locator(".post-record")).toContainText("12:00–14:00");
  await expect(track(lift).locator(".post-record")).toHaveCount(0);
  // Esc in the middle of a drag leaves everything as it was.
  await drag(page, record, { x: grabbed.x, y: (await middle(track(lift))).y });
  await page.keyboard.press("Escape");
  await expect(page.locator(".post-ghost")).toHaveCount(0);
  await page.mouse.up();
  await expect(window).toHaveCount(0);

  // The operation without a time is given one in its window; the post taken then is refused.
  await page.locator(".post-untimed .post-chip", { hasText: "Стук справа" }).click();
  const day = bangkok(1, "00:00").slice(0, 10);
  const fill = (name: string, time: string) => window.getByLabel(name).first().fill(`${day}T${time}`);
  await fill(t("service.planned_start"), "13:00");
  await fill(t("service.planned_end"), "15:00");
  await window.getByRole("combobox", { name: t("service.post"), exact: true }).selectOption(pit);
  await window.getByRole("button", { name: t("common.save"), exact: true }).click();
  await expect(window.getByText(t("errors.post_not_available"))).toBeVisible();
  await window.getByRole("combobox", { name: t("service.post"), exact: true }).selectOption(lift);
  await window.getByRole("button", { name: t("common.save"), exact: true }).click();
  await expect(window).toHaveCount(0);
  await expect(track(lift).locator(".post-record")).toContainText("13:00–15:00");
  await expect(page.locator(".post-untimed")).toHaveCount(0);

  // A week: the record is on its day; dragged to the next one, it keeps its time.
  await page.getByRole("button", { name: t("schedule.span_week"), exact: true }).click();
  const cell = (post: string, on: string) => page.locator(`.post-cell[data-post-track="${post}"][data-day="${on}"]`);
  const next = bangkok(2, "00:00").slice(0, 10);
  await expect(cell(pit, day).locator(".post-chip")).toContainText("12:00–14:00");
  await drag(page, cell(pit, day).locator(".post-chip"), await middle(cell(pit, next)));
  await page.mouse.up();
  await window.getByRole("button", { name: t("common.save"), exact: true }).click();
  await expect(cell(pit, next).locator(".post-chip")).toContainText("12:00–14:00");
  expect(await violations(page)).toEqual([]);
  // The name of a day opens it by the hours.
  await page.locator(".post-day").nth(4).click();
  await expect(page).toHaveURL(new RegExp(`day=${next}.*span=day`));

  // A free time pressed begins a new operation with the post and the start in place.
  await page.getByRole("button", { name: t("schedule.forward"), exact: true }).click();
  await expect(page.locator('.post-schedule[aria-busy="false"]')).toBeVisible();
  const free = track(lift);
  await free.scrollIntoViewIfNeeded();
  const width = (await free.boundingBox())!.width;
  await free.click({ position: { x: (width / 24) * 9.7, y: 20 } });
  await expect(window.getByRole("combobox", { name: t("service.post") })).toHaveValue(lift);
  await expect(window.locator(".date-field.with-time").first()).toHaveAttribute("data-value", bangkok(3, "09:30"));
  await expect(page).toHaveURL(/tab=zones/);
  await page.keyboard.press("Escape");
  await expect(window).toHaveCount(0);

  // Today: a vehicle that stays on the post longer than planned meets the next record.
  const ago = (hours: number) => new Date(Date.now() + hours * 3_600_000).toISOString();
  const { version } = (await ok(page, "GET", `${c}/service/operations/${planned.id}`)).operation as { version: number };
  const late = (
    await ok(page, "POST", `${c}/service/operations/${planned.id}/plan`, {
      expected_version: version,
      post_id: pit,
      planned_start: ago(-3),
      planned_end: ago(-1),
    })
  ).operation as { version: number };
  await ok(page, "POST", `${c}/service/operations/${planned.id}/accept`, {
    expected_version: late.version,
    accepted_at: ago(-3),
    post_id: pit,
  });
  const second = (await ok(page, "GET", `${c}/service/operations/${untimed.id}`)).operation as { version: number };
  await ok(page, "POST", `${c}/service/operations/${untimed.id}/plan`, {
    expected_version: second.version,
    post_id: pit,
    planned_start: ago(-0.5),
    planned_end: ago(1),
  });
  await page.goto(`${s.base}/service?tab=zones&span=week`);
  const conflict = page.locator(".post-conflict");
  await expect(conflict).toContainText(`№ ${untimed.number}`);
  await expect(conflict).toContainText(`№ ${planned.number}`);
  await conflict.getByRole("button", { name: t("service.schedule_move"), exact: true }).click();
  await expect(window.getByText(t("service.schedule_held", { number: planned.number }))).toBeVisible();
  await window.getByRole("combobox", { name: t("service.post"), exact: true }).selectOption(lift);
  await window.getByRole("button", { name: t("common.save"), exact: true }).click();
  await expect(conflict).toHaveCount(0);
});
