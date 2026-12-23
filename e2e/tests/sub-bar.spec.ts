import { expect, test, type Page } from "@playwright/test";

import { createCompany, registerUser, uniqueEmail, waitForServer } from "../lib/api";

// Customer's decision of 23.12.2026: under the tabs of a section stands one line of one height
// on every tab, closed by a rule across the whole page; a button, a choice or a calendar stands
// in the middle between the rule of the tabs and that rule. So the list under the line begins at
// the same place whatever the tab shows, and nothing jumps when the tab is changed.

const HEIGHT = 57;

async function lineOf(page: Page, path: string) {
  await page.goto(path);
  const bar = page.getByTestId("sub-bar");
  await expect(bar).toBeVisible();
  await page.waitForLoadState("networkidle").catch(() => undefined);
  const tabs = (await page.locator(".tabs-bar").first().boundingBox())!;
  const box = (await bar.boundingBox())!;
  // Right under the rule of the tabs, as wide as they are, of the one height, with its rule.
  expect(Math.abs(box.y - (tabs.y + tabs.height)), path).toBeLessThan(1);
  expect(Math.abs(box.width - tabs.width), path).toBeLessThan(1);
  expect(Math.abs(box.height - HEIGHT), path).toBeLessThan(1);
  expect(await bar.evaluate((el) => getComputedStyle(el).borderBottomWidth)).toBe("1px");
  // What is pressed or chosen stands in the middle between the two rules.
  const middles = await bar.locator("button:visible, a.button:visible, select:visible, label.button:visible").evaluateAll((els) =>
    els
      .filter((el) => !el.closest(".tabs, .popup"))
      .map((el) => {
        const r = el.getBoundingClientRect();
        return r.top + r.height / 2;
      }),
  );
  for (const middle of middles) expect(Math.abs(middle - (box.y + (HEIGHT - 1) / 2)), path).toBeLessThan(2);
  // The tabs of the second level stand on the lower rule.
  const second = bar.locator(".tabs");
  if (await second.count()) {
    const at = (await second.first().boundingBox())!;
    expect(Math.abs(at.y + at.height - (box.y + HEIGHT - 1)), path).toBeLessThan(1.5);
  }
  return { box, controls: middles.length };
}

test("one line of one height stands under the tabs of a section on every tab", async ({ page }) => {
  await waitForServer(page);
  await registerUser(page, uniqueEmail("subbar"), "Анна", "Петрова");
  const s = await createCompany(page);

  const finance = ["/finance?tab=money", "/finance?tab=accounts", "/finance?tab=settlements", "/finance?tab=articles", "/finance?tab=drafts", "/orders"];
  const rentals = ["/rentals?tab=schedule", "/rentals?tab=rentals", "/rentals?tab=services", "/rentals?tab=park", "/rentals?tab=catalog"];
  for (const section of [finance, rentals]) {
    const lines = [];
    for (const path of section) lines.push(await lineOf(page, `${s.base}${path}`));
    for (const line of lines) {
      expect(Math.abs(line.box.y - lines[0].box.y)).toBeLessThan(1);
      expect(Math.abs(line.box.height - lines[0].box.height)).toBeLessThan(1);
    }
  }
  // The tabs with something to press have it in the line, not under it.
  expect((await lineOf(page, `${s.base}/finance?tab=money`)).controls).toBeGreaterThan(3);
  expect((await lineOf(page, `${s.base}/finance?tab=accounts`)).controls).toBeGreaterThan(0);
  expect((await lineOf(page, `${s.base}/orders`)).controls).toBeGreaterThan(1);
  expect((await lineOf(page, `${s.base}/rentals?tab=schedule`)).controls).toBeGreaterThan(4);
  expect((await lineOf(page, `${s.base}/rentals?tab=services`)).controls).toBeGreaterThan(1);

  // The lists of the garage and of the contacts have tabs of their own in that line: it is of
  // the same height and stands right under the tabs of the section.
  for (const path of ["/vehicles", "/clients"]) {
    await page.goto(`${s.base}${path}`);
    const second = page.locator(".tabs-bar.second");
    await expect(second).toBeVisible();
    const [tabs, box] = [(await page.locator(".tabs-bar").first().boundingBox())!, (await second.boundingBox())!];
    expect(Math.abs(box.y - (tabs.y + tabs.height)), path).toBeLessThan(1);
    expect(Math.abs(box.height - HEIGHT), path).toBeLessThan(1);
  }
});
