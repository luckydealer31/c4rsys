import { expect, test } from "@playwright/test";

import { violations } from "../lib/a11y";
import { bangkok, createCompany, ok, registerUser, uniqueEmail, waitForServer } from "../lib/api";
import { t } from "../lib/i18n";
import { issueRental, sideScroll } from "../lib/mobile";

// Customer's decision of 26.12.2026: a vehicle whose maintenance is required or soon is marked in
// the park and in the garage, and both lists are narrowed to such vehicles. The company here has a
// rental and no «Service».

test("the park and the garage mark the vehicles that need maintenance", async ({ page, browser, baseURL }) => {
  await waitForServer(page);
  await registerUser(page, uniqueEmail("mark"), "Анна", "Петрова");
  const s = await createCompany(page);
  const c = `/c/${s.cmp}`;
  const vehicle = async (name: string, more: Record<string, unknown> = {}) =>
    (
      (await ok(page, "POST", `${c}/vehicles`, {
        name,
        location_id: s.location,
        odometer_unit: "km",
        vehicle_type: "motorcycle",
        ...more,
      })).vehicle as { id: string }
    ).id;
  const rule = (id: string, name: string, interval: number, ago: number, remind: number | null = null) =>
    ok(page, "POST", `${c}/service/vehicles/${id}/maintenance`, {
      name,
      interval_days: interval,
      remind_days: remind,
      last_done_on: bangkok(-ago, "10:00").slice(0, 10),
    });

  const rows = page.locator("table tbody tr");
  const row = (name: string) => rows.filter({ hasText: name });
  // Under the mileage, the second line of the row.
  const mark = (name: string) => row(name).locator(".odometer-cell .due-mark");
  const underName = (name: string) => row(name).locator(".name-cell .due-mark");
  // Pressed, it has a check mark before its words.
  const only = (n: number) => page.getByRole("button", { name: t("upkeep.mark_filter", { n: String(n) }) });

  // Nothing is due: neither a mark nor the switch.
  const overdue = await vehicle("Скутер Просрочен");
  const soon = await vehicle("Скутер Скоро");
  const fine = await vehicle("Скутер Порядок");
  await page.goto(`${s.base}/rentals?tab=park`);
  await expect(row("Скутер Порядок")).toBeVisible();
  await expect(page.locator(".due-mark")).toHaveCount(0);
  await expect(only(0)).toHaveCount(0);

  await rule(overdue, "Моторное масло", 90, 100);
  await rule(overdue, "Ремень вариатора", 365, 360, 14);
  await rule(soon, "Тормозная жидкость", 365, 360, 14);
  await rule(fine, "Моторное масло", 90, 1);
  // The one in a rental is due too.
  await rule(s.vehicle, "Моторное масло", 90, 100);
  await issueRental(page, s);

  await page.goto(`${s.base}/rentals?tab=park`);
  await expect(mark("Скутер Просрочен")).toHaveText(t("upkeep.mark_required"));
  await expect(mark("Скутер Скоро")).toHaveText(t("upkeep.mark_soon"));
  await expect(mark("Скутер Порядок")).toHaveCount(0);
  await expect(underName("Скутер Просрочен")).toBeHidden();
  // Each work with its date is under the pointer; the required one comes first.
  await expect(mark("Скутер Просрочен")).toHaveAttribute("data-tip", /^Моторное масло: .+\nРемень вариатора: .+$/);
  expect(await violations(page)).toEqual([]);

  // Three of the park are due; with the free ones — two.
  await only(3).click();
  await expect(rows).toHaveCount(3);
  await expect(row("Скутер Порядок")).toHaveCount(0);
  const free = page.getByTestId("park-bar").getByRole("button", { name: new RegExp(`^${t("rentals.park_free")}`) });
  await free.click();
  await expect(rows).toHaveCount(2);
  await expect(only(3)).toHaveAttribute("aria-pressed", "true");
  expect(await violations(page)).toEqual([]);

  // The choice of the list is kept, as its other ones are; the garage has its own.
  await expect
    .poll(async () => JSON.stringify(((await ok(page, "GET", "/me")).user as { list_looks: unknown }).list_looks))
    .toContain('"due":true');
  await page.reload();
  await expect(rows).toHaveCount(2);
  await only(3).click();
  await expect(row("Скутер Порядок")).toBeVisible();

  // The column of the mileage is put off: the mark goes under the name and is not lost.
  await page.getByRole("button", { name: t("columns.title") }).click();
  const mileage = page.locator(".cols-pop").getByLabel(t("vehicles.odometer"), { exact: true });
  await mileage.uncheck();
  await expect(mark("Скутер Просрочен")).toBeHidden();
  await expect(underName("Скутер Просрочен")).toBeVisible();
  await mileage.check();
  await expect(mark("Скутер Просрочен")).toBeVisible();
  await expect(underName("Скутер Просрочен")).toBeHidden();
  await page.keyboard.press("Escape");

  // The mark opens the maintenance of the vehicle.
  await mark("Скутер Просрочен").click();
  // In a window over the park, on the tab of the maintenance (customer's remark of 02.01.2027).
  const over = page.getByTestId("vehicle-window");
  await expect(over.getByRole("tab", { name: t("vehicles.card_service"), exact: true })).toHaveAttribute("aria-selected", "true");
  await expect(over.getByText("Ремень вариатора", { exact: true })).toBeVisible();
  await expect(page).toHaveURL(/\/rentals\?tab=park/);

  // The garage: the same mark and the same switch over the fleet.
  await vehicle("Скутер Клиента", { relation: "client", location_id: null });
  await page.goto(`${s.base}/vehicles`);
  await expect(mark("Скутер Просрочен")).toHaveText(t("upkeep.mark_required"));
  await expect(row("Скутер Порядок")).toBeVisible();
  // The mileage with the mark under it is as high as the name with its ID: the rows look even.
  await expect(row("Toyota Yaris").locator(".odometer-cell")).toHaveText(new RegExp(`km\\s*${t("upkeep.mark_required")}$`));
  const height = async (name: string) => (await row(name).boundingBox())!.height;
  expect(await height("Toyota Yaris")).toBeLessThanOrEqual((await height("Скутер Порядок")) + 2);
  await only(3).click();
  await expect(rows).toHaveCount(3);
  expect(await violations(page)).toEqual([]);
  // The client vehicles have no maintenance rules: their list is not narrowed by the switch.
  await page.getByRole("tab", { name: t("vehicles.tab_client"), exact: true }).click();
  await expect(row("Скутер Клиента")).toBeVisible();
  await expect(page.locator(".toggle-chip")).toHaveCount(0);

  // § 9.1.13: who only gives the vehicles out sees the mark too; the phone shows it whole.
  const context = await browser.newContext({ baseURL, locale: "ru-RU", timezoneId: "Asia/Bangkok", ignoreHTTPSErrors: true, viewport: { width: 390, height: 844 } });
  const seer = await context.newPage();
  await seer.goto("/");
  await registerUser(seer, uniqueEmail("mark-seer"), "Олег", "Прокатчик");
  const me = (await ok(seer, "GET", "/me")).user as { public_id: string };
  const invitation = (
    await ok(page, "POST", `${c}/employees/invitations`, {
      target: me.public_id,
      position_name: "Прокатчик",
      rights: ["vehicle.view", "rental.view", "rental.issue"].map((permission) => ({ type: "grant", permission })),
    })
  ).invitation as { id: string };
  await ok(seer, "POST", `/invitations/${invitation.id}/accept`);
  for (const path of ["/rentals?tab=park", "/vehicles"]) {
    await seer.goto(`${s.base}${path}`);
    await expect(seer.locator("table tbody tr").filter({ hasText: "Скутер Просрочен" }).locator(".odometer-cell .due-mark")).toBeVisible();
    await expect(seer.getByRole("button", { name: t("upkeep.mark_filter", { n: "3" }) })).toBeVisible();
    expect(await sideScroll(seer)).toBe(0);
  }
  await context.close();
});
