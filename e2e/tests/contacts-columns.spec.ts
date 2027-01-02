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
    tax_number: "1234567890123",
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
    t("cards.column_kind"),
    t("clients.birth_date"),
    t("cards.field_registration_address"),
    t("cards.column_email"),
    t("clients.phone"),
    t("cards.column_license"),
    t("cards.field_tax_number"),
  ]);
  // The e-mail and the phone are columns: there is no column of all the contacts.
  await expect(page.locator("table thead th").filter({ hasText: t("cards.column_contacts") })).toHaveCount(0);
  const person = page.locator("tbody tr").filter({ hasText: "Сидоров" });
  for (const text of ["17.05.1990", "Пхукет, Чалонг, 12/3", "ivan@example.com", "+66811112233", "77 AB 123456", `${t("cards.valid_to")} 01.03.2030`, "B, C", t("clients.kind_person"), "1234567890123"])
    await expect(person).toContainText(text);
  // The e-mail and the phone are cells of their own.
  await expect(person.locator("td").filter({ hasText: "ivan@example.com" })).not.toContainText("+66811112233");
  // A company has neither a birth date nor a licence.
  const firm = page.locator("tbody tr").filter({ hasText: "ООО Ромашка" });
  await expect(firm).toContainText("office@example.com");
  await expect(firm).toContainText(t("clients.kind_company"));
  // A contact is blue and not underlined, as whatever is pressed.
  const blue = await person.locator("td a").first().evaluate((one) => getComputedStyle(one).color);
  const links = person.locator(".contact-link");
  await expect(links).toHaveCount(2);
  for (const link of await links.all()) {
    expect(await link.evaluate((one) => getComputedStyle(one).textDecorationLine)).toBe("none");
    expect(await link.evaluate((one) => getComputedStyle(one).color)).toBe(blue);
  }
  await expect(firm).not.toContainText(t("cards.valid_to"));

  // An e-mail no mail program takes is copied, as a phone is, and says so.
  await person.locator(".contact-link").filter({ hasText: "ivan@example.com" }).click();
  await expect(person).toContainText(t("persons.copied"));
  await expect(person).toContainText("ivan@example.com");
  // A name pressed opens the card in a window over the list (the setting of the profile is
  // «in a window» from the start): the address stays, the tabs of the card are switched inside.
  await person.getByRole("link", { name: "Иван Сидоров" }).click();
  const card = page.getByTestId("contact-window");
  // The window is named by the card: the word of the role is not drawn above the name, and the
  // sign of the page stands right after the name (customer's remark of 02.01.2027).
  {
    const name = card.getByTestId("person-head").getByRole("heading");
    await expect(name).toBeVisible();
    const role = card.getByTestId("card-role");
    await expect(role).toHaveText(t("persons.role_client"));
    const [title, whose, sign] = [
      (await name.boundingBox())!, (await role.boundingBox())!, (await card.getByRole("link", { name: t("cards.open_page"), exact: true }).boundingBox())!,
    ];
    // The name, the role (grey), the sign of the page — in this order; a single role has no switch.
    expect(whose.x).toBeGreaterThan(title.x + title.width - 1);
    expect(sign.x).toBeGreaterThan(whose.x + whose.width - 1);
    expect(sign.x - (whose.x + whose.width)).toBeLessThan(24);
    await expect(card.getByTestId("role-switch")).toHaveCount(0);
    expect((await page.getByRole("dialog").locator(".modal-body > .page-head h2").boundingBox())!.width).toBeLessThan(3);
  }
  await expect(card).toContainText("Иван Сидоров");
  await expect(card).toContainText("17.05.1990");
  await expect(page).toHaveURL(/\/clients(\?tab=clients)?$/);
  await expect(card.getByRole("button", { name: t("common.back"), exact: true })).toHaveCount(0);
  await card.getByRole("tab", { name: t("cards.tab_history"), exact: true }).click();
  await expect(page).toHaveURL(/\/clients(\?tab=clients)?$/);
  await card.getByRole("tab", { name: t("cards.tab_main"), exact: true }).click();
  await page.keyboard.press("Escape");
  await expect(card).toHaveCount(0);
  // The three dots of a row: short words (customer's remark of 31.12.2026).
  await person.getByRole("button", { name: t("cards.row_actions"), exact: true }).click();
  await expect(person.getByRole("menuitem")).toHaveText([t("cards.menu_archive"), t("cards.menu_blacklist")]);
  // The menu is as wide as its words (customer's remark of 31.12.2026).
  const wide = await person.locator(".row-menu-pop").evaluate((el) => el.getBoundingClientRect().width);
  expect(wide).toBeLessThan(190);
  await page.keyboard.press("Escape");
  // The window leads to the page of the card by the sign beside its title.
  await person.getByRole("link", { name: "Иван Сидоров" }).click();
  await page.getByRole("link", { name: t("cards.open_page"), exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/clients/${made.id}$`));
  await expect(page.getByTestId("contact-window")).toHaveCount(0);
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Иван Сидоров");
  await page.goto(`${s.base}/clients`);

  // The employees: the button of the columns, the phone and the e-mail.
  await page.goto(`${s.base}/clients?tab=employees`);
  await expect(page.locator("table thead th:visible")).toContainText([t("employees.name"), t("employees.position"), t("clients.phone"), t("cards.column_email"), t("employees.state"), t("clients.birth_date"), t("employees.access_column")]);
  await page.getByRole("button", { name: t("columns.title"), exact: true }).click();
  const menu = page.getByRole("group", { name: t("columns.title") });
  await menu.getByLabel(t("employees.access_column"), { exact: true }).uncheck();
  await expect(page.locator("table thead th").filter({ hasText: t("employees.access_column") })).toBeHidden();
  await menu.getByLabel(t("employees.access_column"), { exact: true }).check();
  await page.keyboard.press("Escape");
  // The birth date of an employee: written down by the company while the profile gives none.
  // The three dots of an employee: what is done with the access (customer's decision of
  // 31.12.2026). The owner's own row has none — an invited employee has.
  const menus = page.getByTestId("row-actions");
  if (await menus.count()) {
    await menus.first().getByRole("button", { name: t("cards.row_actions"), exact: true }).click();
    await expect(menus.first().getByRole("menuitem").first()).toBeVisible();
    await page.keyboard.press("Escape");
  }
  await page.locator("tbody tr").first().getByRole("link").first().click();
  const staff = page.getByTestId("contact-window");
  await staff.getByRole("button", { name: t("common.edit"), exact: true }).first().click();
  const form = page.locator("dialog").last();
  const born = form.getByLabel(t("clients.birth_date"), { exact: true });
  await born.fill("03.02.1991");
  await born.press("Tab");
  await form.getByRole("button", { name: t("common.save"), exact: true }).click();
  await expect(staff).toContainText("03.02.1991");
  await page.keyboard.press("Escape");
  await expect(staff).toHaveCount(0);
  await expect(page.locator("tbody tr").first()).toContainText("03.02.1991");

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
