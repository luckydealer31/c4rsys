import { expect, test } from "@playwright/test";

import { createCompany, ok, registerUser, uniqueEmail, waitForServer } from "../lib/api";
import { t } from "../lib/i18n";

// Customer's decisions of 31.12.2026. The lists of the contacts show, after the name, the birth
// date, the registration address, the e-mail and the phone as columns of their own, and the
// driving licence — its number, until when it is valid and its categories. The employees have the
// button of the columns, the phone and the e-mail. In the card the dates stand under captions.
test("the lists of the contacts show the data of a card in columns of their own", async ({ page }) => {
  await waitForServer(page);
  await registerUser(page, uniqueEmail("columns"), "Анна", "Петрова");
  const s = await createCompany(page);
  const made = (
    await ok(page, "POST", `/c/${s.cmp}/clients`, {
      kind: "person",
      first_name: "Иван",
      last_name: "Сидоров",
      birth_date: "1990-05-17",
      contacts: [
        { kind: "phone", value: "+66811112233" },
        { kind: "email", value: "ivan@example.com" },
      ],
    })
  ).client as { id: string; version: number };
  await ok(page, "PATCH", `/c/${s.cmp}/clients/${made.id}`, {
    expected_version: made.version,
    registration_address: "Пхукет, Чалонг, 12/3",
    driver_license: { number: "77 AB 123456", country: "", issued_on: "2020-03-01", expires_on: "2030-03-01", issued_by: "", categories: ["B", "C"] },
  });
  await ok(page, "POST", `/c/${s.cmp}/clients`, {
    kind: "company",
    company_name: "ООО Ромашка",
    contacts: [{ kind: "email", value: "office@example.com" }],
  });

  await page.goto(`${s.base}/clients`);
  const heads = page.locator("table thead th:visible");
  await expect(heads).toContainText([
    t("cards.column_name"),
    t("clients.birth_date"),
    t("cards.field_registration_address"),
    t("cards.column_email"),
    t("clients.phone"),
    t("cards.column_license"),
  ]);
  const person = page.locator("tbody tr").filter({ hasText: "Сидоров" });
  for (const text of ["17.05.1990", "Пхукет, Чалонг, 12/3", "ivan@example.com", "+66811112233", "77 AB 123456", `${t("cards.valid_to")} 01.03.2030`, "B, C"])
    await expect(person).toContainText(text);
  // The e-mail and the phone are cells of their own.
  await expect(person.locator("td").filter({ hasText: "ivan@example.com" })).not.toContainText("+66811112233");
  // A company has neither a birth date nor a licence.
  const firm = page.locator("tbody tr").filter({ hasText: "ООО Ромашка" });
  await expect(firm).toContainText("office@example.com");
  await expect(firm).not.toContainText(t("cards.valid_to"));

  // The employees: the button of the columns, the phone and the e-mail.
  await page.goto(`${s.base}/clients?tab=employees`);
  await expect(page.locator("table thead th:visible")).toContainText([t("employees.name"), t("employees.position"), t("clients.phone"), t("cards.column_email")]);
  await page.getByRole("button", { name: t("columns.title"), exact: true }).click();
  const menu = page.getByRole("group", { name: t("columns.title") });
  await menu.getByLabel(t("employees.rights"), { exact: true }).uncheck();
  await expect(page.locator("table thead th").filter({ hasText: t("employees.rights") })).toBeHidden();
  await menu.getByLabel(t("employees.rights"), { exact: true }).check();
  await page.keyboard.press("Escape");

  // The card: the dates stand under their captions, in the form too.
  await page.goto(`${s.base}/clients/${made.id}`);
  await page.getByRole("button", { name: t("common.edit"), exact: true }).first().click();
  const caption = page.locator("dialog .float-field").filter({ hasText: t("clients.birth_date") }).locator("> span");
  await expect(caption).toBeVisible();
  // Nothing of the field covers its caption.
  const seen = await caption.evaluate((span) => {
    const box = span.getBoundingClientRect();
    return document.elementFromPoint(box.left + 3, box.top + box.height / 2) === span || getComputedStyle(span).pointerEvents === "none";
  });
  expect(seen).toBe(true);
});
