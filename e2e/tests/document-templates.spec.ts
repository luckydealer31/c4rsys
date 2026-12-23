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
  const tab = (key: string) => page.getByRole("tab", { name: t(`documents.${key}`), exact: true });
  await expect(tab("own_templates")).toHaveAttribute("aria-selected", "true");
  await expect(page.getByText(t("documents.no_own_templates"))).toBeVisible();
  await page.getByRole("link", { name: t("documents.to_starting"), exact: true }).click();
  await expect(tab("starting_templates")).toHaveAttribute("aria-selected", "true");
  const language = page.getByLabel(t("documents.template_language"), { exact: true });
  const starting = page.locator(".card");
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
  await page.goto(`${s.base}/documents/templates?tab=starting`);
  await expect(page.locator(".bar-pick select")).toHaveValue("en");
  await expect(page.getByRole("link", { name: CONTRACT.en, exact: true })).toBeVisible();
});

// Customer's remark of 24.12.2026: a template of the company did not go away once it was made.
// One never used is deleted; one that documents were made by goes to the archive and back.
test("a template of the company is deleted, or put into the archive when it was used", async ({ page }) => {
  await waitForServer(page);
  await registerUser(page, uniqueEmail("owntemplates"), "Анна", "Петрова");
  const s = await createCompany(page);
  const { templates } = (await ok(page, "GET", `/c/${s.cmp}/document-templates`)) as { templates: { id: string; title: string }[] };
  const copyOf = async (title: string) =>
    ((await ok(page, "POST", `/c/${s.cmp}/document-templates`, { copy_from: templates.find((x) => x.title === title)!.id })).template as { id: string }).id;
  await copyOf(CONTRACT.ru);
  const used = await copyOf(SUPPLIER.ru);
  const party = (await ok(page, "POST", `/c/${s.cmp}/counterparties`, {
    kind: "company",
    company_name: "Garage Ltd",
    contacts: [{ kind: "email", value: "g@x.example" }],
  })).counterparty as { id: string };
  await ok(page, "POST", `/c/${s.cmp}/documents/from-template`, { template_id: used, source_id: party.id });

  await page.goto(`${s.base}/documents/templates`);
  const row = (title: string) => page.getByRole("row").filter({ hasText: title });
  const press = (place: Locator, key: string) => place.getByRole("button", { name: t(`documents.${key}`), exact: true }).click();
  const window = page.locator("dialog.modal-centered");
  await expect(page.locator("tbody tr")).toHaveCount(2);

  // The search of the section narrows the list by the name.
  const search = page.getByRole("searchbox");
  await search.fill("аренды");
  await search.press("Enter");
  await expect(page.locator("tbody tr")).toHaveCount(1);
  await search.fill("");
  await expect(page.locator("tbody tr")).toHaveCount(2);

  // On a phone the buttons of a row are on the screen.
  const wide = page.viewportSize()!;
  await page.setViewportSize({ width: 390, height: 844 });
  for (const key of ["own_edit", "own_delete"]) {
    const at = (await row(CONTRACT.ru).getByRole("button", { name: t(`documents.${key}`), exact: true }).boundingBox())!;
    expect(at.x).toBeGreaterThanOrEqual(0);
    expect(at.x + at.width).toBeLessThanOrEqual(390);
  }
  await page.setViewportSize(wide);

  // Never used: deleted for good, after a question.
  await press(row(CONTRACT.ru), "own_delete");
  await expect(window).toContainText(t("documents.delete_ask", { name: CONTRACT.ru }));
  await press(window, "own_delete");
  await expect(window).toHaveCount(0);
  await expect(page.locator("tbody tr")).toHaveCount(1);

  // Used: opened by «Edit», and there put into the archive; it leaves the list, is found with
  // the archive shown, and comes back.
  await press(row(SUPPLIER.ru), "own_edit");
  await expect(page.locator("textarea")).toBeVisible();
  await press(page.locator("form"), "delete_template");
  await expect(window).toContainText(t("documents.delete_kept", { name: SUPPLIER.ru }));
  await press(window, "archive_button");
  await expect(page).toHaveURL(/documents\/templates\?tab=own$/);
  await expect(page.getByText(t("documents.no_own_templates"))).toBeVisible();
  await page.getByLabel(t("documents.show"), { exact: true }).selectOption("all");
  await expect(row(SUPPLIER.ru)).toContainText(t("documents.archived"));
  await press(row(SUPPLIER.ru), "restore_template");
  await expect(row(SUPPLIER.ru)).not.toContainText(t("documents.archived"));
});
