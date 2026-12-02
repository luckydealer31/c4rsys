import { expect, test } from "@playwright/test";

import { createCompany, ok, registerUser, uniqueEmail, waitForServer } from "../lib/api";
import { t } from "../lib/i18n";

// The card of an employee in tabs (customer's remark of 02.12.2026): the card itself first, the
// journal of actions apart — its filters in one line, the entries scrolled in their own window.
test("the card of an employee is in tabs and the journal is scrolled in itself", async ({ page }) => {
  await waitForServer(page);
  await registerUser(page, uniqueEmail("director"), "Анна", "Петрова");
  const s = await createCompany(page);
  const employees = (await ok(page, "GET", `/c/${s.cmp}/employees`)).employees as { id: string }[];
  await page.goto(`${s.base}/clients/employees/${employees[0].id}`);

  const tab = (key: string) => page.getByRole("tab", { name: t(key), exact: true });
  await expect(tab("cards.tab_main")).toHaveAttribute("aria-selected", "true");
  await expect(page.getByTestId("employee-journal")).toHaveCount(0);

  // One block: the identifier stands under the name, the card is changed by the pencil.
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
