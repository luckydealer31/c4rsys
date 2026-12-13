import { expect, test, type Locator } from "@playwright/test";

import { call, createCompany, ok, registerUser, uniqueEmail, waitForServer } from "../lib/api";
import { t } from "../lib/i18n";

// Audit item 41: an employee without a right (§ 23.1, § 23.5). The rental manager of the company
// has the right to issue taken away by a personal restriction: the interface does not offer the
// issue, and the server refuses it when it is sent anyway.

async function choose(select: Locator, text: string) {
  const option = select.locator("option", { hasText: text });
  await expect(option).toHaveCount(1);
  await select.selectOption((await option.getAttribute("value")) ?? "");
}

test("an employee without the right to issue is refused by the server", async ({ page, browser, baseURL }) => {
  await waitForServer(page);
  await registerUser(page, uniqueEmail("director"), "Анна", "Петрова");
  const s = await createCompany(page);

  // The employee: another browser, invited with the rental manager's set minus the issue.
  const own = await browser.newContext({ baseURL, locale: "ru-RU", timezoneId: "Asia/Bangkok", ignoreHTTPSErrors: true });
  const staff = await own.newPage();
  await registerUser(staff, uniqueEmail("manager"), "Олег", "Смирнов");
  const me = (await ok(staff, "GET", "/me")).user as { public_id: string };
  const invitation = (
    await ok(page, "POST", `/c/${s.cmp}/employees/invitations`, {
      target: me.public_id,
      position_name: "Менеджер",
      rights: [
        { type: "set", set: "rental_manager" },
        { type: "deny", permission: "rental.issue" },
      ],
    })
  ).invitation as { id: string };
  // The states of the employees are chosen from the heading of their column (customer's
  // decision of 13.12.2026): everybody at first, then only the invited one.
  await page.goto(`${s.base}/clients?tab=employees`);
  const people = page.locator("table tbody tr");
  await expect(people).toHaveCount(2);
  await page.locator("thead").getByRole("button", { name: t("employees.state"), exact: true }).click();
  await page.getByRole("checkbox", { name: t("employees.state_invited"), exact: true }).check();
  await expect(people).toHaveCount(1);
  await expect(people).toContainText(t("employees.state_invited"));
  await page.keyboard.press("Escape");
  await ok(staff, "POST", `/invitations/${invitation.id}/accept`);

  // The list of rentals is open; the issue is not offered.
  await staff.goto(`${s.base}/rentals`);
  await expect(staff.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(staff.locator(".section-actions").getByRole("link", { name: t("rentals.side_rental"), exact: true })).toHaveCount(0);

  // The screen of a new rental opened by its address: the server refuses, nothing is created.
  await staff.goto(`${s.base}/rentals/new`);
  await choose(staff.getByRole("combobox", { name: t("rentals.vehicle"), exact: true }), "Toyota Yaris");
  await choose(staff.getByRole("combobox", { name: t("rentals.tariff"), exact: true }), "Сутки");
  await staff.getByLabel(t("rentals.find_client")).fill("Иван Петров");
  await staff.getByRole("button", { name: /Иван Петров ·/ }).click();
  const tomorrow = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  await staff.getByLabel(t("rentals.planned_end")).fill(`${tomorrow}T23:00`);
  await staff.getByRole("button", { name: t("vehicles.action_rental"), exact: true }).click();
  await expect(staff.getByText(t("errors.permission_denied"))).toBeVisible();
  await expect(staff).toHaveURL(/\/rentals\/new$/);

  // The same request straight to the API: 403, and no rental exists.
  const [status, answer] = await call(staff, "POST", `/c/${s.cmp}/rentals/issue`, {
    vehicle_card_id: s.vehicle,
    client_id: s.client,
    tariff_id: s.tariff,
    issue_location_id: s.location,
    odometer: "10000",
    fuel: "8",
  });
  expect(status).toBe(403);
  expect((answer.error as { code: string }).code).toBe("PERMISSION_DENIED");
  const rentals = (await ok(page, "GET", `/c/${s.cmp}/rentals`)).rentals as unknown[];
  expect(rentals).toHaveLength(0);
  await own.close();

  // The card of an employee in tabs (customer's remarks of 02.12.2026): one block of data with
  // the pencil first, the journal of actions apart — its filters in one line, the entries
  // scrolled in their own window. Checked here, with the director at hand: one more
  // registration would go over the limit of codes from one address in an hour.
  const employees = (await ok(page, "GET", `/c/${s.cmp}/employees`)).employees as { id: string }[];
  await page.goto(`${s.base}/clients/employees/${employees[0].id}`);

  const tab = (key: string) => page.getByRole("tab", { name: t(key), exact: true });
  await expect(tab("cards.tab_main")).toHaveAttribute("aria-selected", "true");
  await expect(page.getByTestId("employee-journal")).toHaveCount(0);

  // One block: the identifier is the first line of the data, the card is changed by the pencil.
  await expect(page.getByTestId("copy-id")).toBeVisible();
  await expect(page.getByRole("button", { name: t("common.save"), exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: t("common.edit"), exact: true }).click();
  await page.getByLabel(t("employees.work_phone"), { exact: true }).fill("+66 80 000 0000");
  await page.getByRole("button", { name: t("common.save"), exact: true }).click();
  await expect(page.getByRole("button", { name: t("common.save"), exact: true })).toHaveCount(0);
  await expect(page.getByText("+66 80 000 0000")).toBeVisible();

  await tab("cards.tab_settings").click();

  await tab("employees.journal").click();
  const journal = page.getByTestId("employee-journal");
  await expect(journal.getByRole("row").nth(1)).toBeVisible();
  // The filters stand in one line.
  const tops = await journal.locator(".journal-bar > *").evaluateAll((list) => list.map((el) => el.getBoundingClientRect().top));
  expect(Math.max(...tops) - Math.min(...tops)).toBeLessThan(20);
  // The window of the entries ends inside the screen: the page itself is not scrolled.
  const box = await journal.locator(".journal-window").boundingBox();
  const screen = page.viewportSize();
  expect(box!.y + box!.height).toBeLessThanOrEqual(screen!.height);
  expect(await page.evaluate(() => document.documentElement.scrollHeight - window.innerHeight < 8)).toBe(true);
});
