import { expect, test, type Locator, type Page } from "@playwright/test";

import { bangkokIso, createCompany, ok, registerUser, uniqueEmail, waitForServer } from "../lib/api";
import { t } from "../lib/i18n";

// Customer's decision of 28.12.2026: on a slow connection a step of a service pressed again, or the
// next one pressed at once, is neither refused for «data changed» nor written down twice.
const DELAY = 1500;

/** What is read again after a command comes late. */
async function slowly(page: Page, url: string) {
  await page.route(url, async (route) => {
    if (route.request().method() === "GET") await new Promise((resolve) => setTimeout(resolve, DELAY));
    await route.continue().catch(() => undefined);
  });
}

/** Pressed, and pressed again as soon as the server has answered, if it still can be. */
async function twice(page: Page, button: Locator) {
  const answered = page.waitForResponse((response) => response.request().method() !== "GET");
  await button.click();
  expect((await answered).ok()).toBe(true);
  await page.waitForTimeout(300);
  if ((await button.count()) && (await button.isEnabled())) await button.click({ timeout: 1000 });
  await page.waitForTimeout(300);
}

test("the steps of a service pressed quickly on a slow connection", async ({ page }) => {
  await waitForServer(page);
  await registerUser(page, uniqueEmail("slow"), "Анна", "Петрова");
  const s = await createCompany(page);
  const c = `/c/${s.cmp}`;
  await ok(page, "POST", `${c}/modules/service/connect`, { locations: [s.location] });
  const works: string[] = [];
  for (const name of ["Замена масла", "Мойка"]) {
    works.push(((await ok(page, "POST", `${c}/service/works`, { name, pricing: "fixed", price: "500" })).work as { id: string }).id);
  }
  await ok(page, "POST", `${c}/counterparties`, { kind: "company", company_name: "Кузовной цех", contacts: [{ kind: "phone", value: "+66812340000" }] });
  type Op = { id: string; version: number; handovers: unknown[]; findings: unknown[] };
  const make = async (work_ids: string[]) =>
    (await ok(page, "POST", `${c}/service/operations`, { vehicle_card_id: s.vehicle, location_id: s.location, client_id: s.client, reason: "Стук", work_ids }))
      .operation as Op;
  const read = async (id: string) => (await ok(page, "GET", `${c}/service/operations/${id}`)).operation as Op;

  const refused: string[] = [];
  page.on("response", (response) => {
    if (response.request().method() !== "GET" && !response.ok()) refused.push(`${response.status()} ${response.url()}`);
  });
  const window = page.getByRole("dialog");
  const named = (root: Page | Locator, key: string) => root.getByRole("button", { name: t(key), exact: true });
  const step = page.getByTestId("next-step");
  const job = page.getByTestId("service-job").first();

  const op = await make(works.slice(0, 1));
  await page.goto(`${s.base}/service/operations/${op.id}`);
  await expect(named(step, "service.accept")).toBeVisible();
  await slowly(page, `**/service/operations/${op.id}`);
  await twice(page, named(step, "service.accept"));

  // A part is handed over, and a problem written down, once each.
  await named(page, "service.to_contractor").click();
  await window.getByRole("combobox").first().selectOption("part");
  await window.getByRole("textbox", { name: t("service.part_description"), exact: true }).fill("Стартер");
  await window.getByRole("combobox", { name: t("service.contractor"), exact: true }).selectOption({ label: "Кузовной цех" });
  await twice(page, named(window, "service.hand_over"));
  await expect(window).toHaveCount(0);
  await named(page.getByTestId("findings"), "findings.add").click();
  await window.getByLabel(t("findings.what")).fill("Стёрты колодки");
  await window.getByRole("radio").first().check();
  await twice(page, named(window, "common.save"));
  await expect(window).toHaveCount(0);
  const written = await read(op.id);
  expect([written.handovers.length, written.findings.length]).toEqual([1, 1]);

  // A work is taken and begun at once, then done, and the service is finished.
  await job.getByRole("button", { name: `${t("cards.row_actions")}: Замена масла` }).click();
  const taken = page.waitForResponse((response) => response.url().endsWith("/take"));
  await page.getByRole("menuitem", { name: t("service.take"), exact: true }).click();
  await taken;
  await named(job, "service.start").click();
  await twice(page, named(window, "service.start"));
  await named(job, "service.complete").click();
  await window.getByLabel(t("service.odometer")).fill("42000");
  await twice(page, named(window, "service.complete"));
  await twice(page, named(step, "service.finish"));
  await expect(page.getByRole("heading", { level: 1 })).toContainText(t("service.state_works_done"));

  // The same on the screen of a mechanic.
  const other = await make(works.slice(1));
  await ok(page, "POST", `${c}/service/operations/${other.id}/accept`, { expected_version: other.version, accepted_at: bangkokIso(-1, "10:00") });
  await slowly(page, "**/service/my-works*");
  await page.goto(`${s.base}/service?tab=my`);
  const mine = page.getByTestId("my-work").filter({ hasText: "Мойка" });
  await twice(page, named(mine, "service.take"));
  await twice(page, named(mine, "service.start"));
  await expect(mine).toHaveAttribute("data-state", "in_progress");
  expect(refused).toEqual([]);
});
