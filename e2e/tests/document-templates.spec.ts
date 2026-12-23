import { expect, test, type Locator } from "@playwright/test";

import { createCompany, ok, registerUser, uniqueEmail, waitForServer } from "../lib/api";
import { t } from "../lib/i18n";

// Customer's decision of 23.12.2026: the starting templates are shown in the language of the
// interface, or in English when it has no translation; the language is changed by hand where the
// templates are looked at and where a document is made.
const CONTRACT = { ru: "Договор аренды Т/С", en: "Vehicle rental agreement", th: "สัญญาเช่ารถ" };
const SUPPLIER = { ru: "Договор с поставщиком или исполнителем", en: "Agreement with a supplier or contractor" };

/** The list of choice of a field of a form, by the name written over it. */
function choice(place: Locator, name: string): Locator {
  return place.locator("label.field").filter({ has: place.page().locator("span").getByText(name, { exact: true }) }).locator("select");
}

test("the language of the starting templates is that of the interface and is changed by hand", async ({ page }) => {
  await waitForServer(page);
  await registerUser(page, uniqueEmail("templates"), "Анна", "Петрова");
  const s = await createCompany(page);

  // The list: each template once, in Russian as the interface.
  await page.goto(`${s.base}/documents/templates`);
  const language = page.getByLabel(t("documents.template_language"), { exact: true });
  const starting = page.locator(".card").filter({ has: page.getByRole("heading", { name: t("documents.starting_templates"), exact: true }) });
  await expect(language).toHaveValue("ru");
  await expect(starting.locator("tbody tr")).toHaveCount(15);
  await expect(starting.getByRole("link", { name: CONTRACT.ru, exact: true })).toBeVisible();
  await expect(language.locator("option")).toHaveText(["English", "Русский", "ไทย"]);
  await language.selectOption("en");
  await expect(starting.locator("tbody tr")).toHaveCount(15);
  await expect(starting.getByRole("link", { name: CONTRACT.ru, exact: true })).toHaveCount(0);

  // A template is looked at, and turned to another language where it is open; the names of the
  // data stand in place of the codes of the fields. The way back keeps the language.
  await starting.getByRole("link", { name: CONTRACT.en, exact: true }).click();
  const heading = page.locator(".card-head h1");
  const content = page.locator(".document-content");
  await expect(heading).toHaveText(CONTRACT.en);
  await expect(heading).toBeInViewport();
  expect(await page.evaluate(() => window.scrollY)).toBe(0);
  await expect(language).toHaveValue("en");
  await expect(content.locator(".missing").first()).toBeVisible();
  await expect(content).not.toContainText("{{");
  await language.selectOption("th");
  await expect(heading).toHaveText(CONTRACT.th);
  await expect(content).toContainText("ผู้เช่า");
  await expect(page.locator("textarea")).toHaveCount(0);
  await page.getByRole("link", { name: `← ${t("documents.templates")}`, exact: true }).click();
  await expect(language).toHaveValue("th");
  await expect(starting.getByRole("link", { name: CONTRACT.th, exact: true })).toBeVisible();

  // A copy is made in the language that is shown and is edited as the company's own template.
  await starting.getByRole("row").filter({ hasText: CONTRACT.th }).getByRole("button", { name: t("documents.copy_template"), exact: true }).click();
  await expect(page.locator("textarea")).toHaveValue(/ผู้เช่า/);
  await expect(choice(page.locator("form"), t("documents.language"))).toHaveValue("th");

  // A document is made in the language of the interface, or in another one chosen by hand: the
  // chosen template stays chosen.
  const party = (await ok(page, "POST", `/c/${s.cmp}/counterparties`, {
    kind: "company",
    company_name: "Garage Ltd",
    contacts: [{ kind: "email", value: "g@x.example" }],
  })).counterparty as { id: string };
  await page.goto(`${s.base}/clients/counterparties/${party.id}?tab=settings`);
  const making = page.locator(".card").filter({ has: page.getByRole("heading", { name: t("documents.make"), exact: true }) });
  const template = choice(making, t("documents.template"));
  const madeIn = choice(making, t("documents.template_language"));
  await expect(madeIn).toHaveValue("ru");
  await template.selectOption({ label: SUPPLIER.ru });
  await expect(making.locator(".document-content h1")).toContainText("Договор");
  await madeIn.selectOption("en");
  await expect(template.locator("option:checked")).toHaveText(SUPPLIER.en);
  await expect(making.locator(".document-content h1")).toContainText("Agreement");
  await expect(making.locator(".document-content")).not.toContainText("{{");
  await making.getByRole("button", { name: t("documents.make_button"), exact: true }).click();
  await expect(page).toHaveURL(/\/documents\/[0-9a-f-]{36}$/);
  await expect(page.locator(".document-content h1")).toContainText("Agreement");

  // Where there is no template, a small window in the middle says so (customer's remarks of
  // 21.12.2026): «OK», then «To the templates», in the middle of the window.
  await page.goto(`${s.base}/clients/${s.client}?tab=settings`);
  await page.getByRole("button", { name: t("documents.make"), exact: true }).click();
  const noTemplate = page.locator("dialog.modal-centered").filter({ hasText: t("documents.no_template_own") });
  await expect(noTemplate.getByRole("heading", { name: t("documents.no_template_title") })).toBeVisible();
  const okBox = (await noTemplate.getByRole("button", { name: t("calendar.ok"), exact: true }).boundingBox())!;
  const toBox = (await noTemplate.getByRole("link", { name: t("documents.no_template_open"), exact: true }).boundingBox())!;
  const winBox = (await noTemplate.boundingBox())!;
  expect(okBox.x).toBeLessThan(toBox.x);
  expect(Math.abs((okBox.x + toBox.x + toBox.width) / 2 - winBox.x - winBox.width / 2)).toBeLessThan(6);
  await noTemplate.getByRole("button", { name: t("calendar.ok"), exact: true }).click();
  await expect(noTemplate).toHaveCount(0);

  // The interface in English: the templates are in English by themselves.
  await ok(page, "PATCH", "/me", { language: "en" });
  await page.goto(`${s.base}/documents/templates`);
  await expect(page.locator(".bar-pick select")).toHaveValue("en");
  await expect(page.getByRole("link", { name: CONTRACT.en, exact: true })).toBeVisible();
});
