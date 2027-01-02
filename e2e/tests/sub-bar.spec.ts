import { expect, test, type Locator, type Page } from "@playwright/test";

import { createCompany, ok, registerUser, uniqueEmail, waitForServer } from "../lib/api";
import { t } from "../lib/i18n";

// Customer's decision of 23.12.2026: under the tabs of a section stands one line of one height
// on every tab, closed by a rule across the whole page; a button, a choice or a calendar stands
// in the middle between the rule of the tabs and that rule. So the list under the line begins at
// the same place whatever the tab shows, and nothing jumps when the tab is changed.

const HEIGHT = 57;

/** Where the words of each stand: the middle of their text, not of the box around it. */
function wordsMiddles(controls: Locator) {
  return controls.evaluateAll((els) =>
    els.map((el) => {
      const range = document.createRange();
      range.selectNodeContents(el);
      const r = range.getBoundingClientRect();
      return r.top + r.height / 2;
    }),
  );
}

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
  // A button that begins a record carries its words alone, with no plus before them (customer's
  // remark of 23.12.2026: «New rental» says for itself that something is added).
  await expect(bar.locator(".section-actions :is(button, a.button, label.button) svg"), path).toHaveCount(0);
  for (const words of await bar.locator(".section-actions :is(button, a.button, label.button)").allInnerTexts())
    expect(words.trim().startsWith("+"), path).toBe(false);
  // The tabs of the second level stand on the lower rule, and their words in the middle of the
  // line, at the height of the switch and the buttons beside them — no stairs (customer's
  // remark of 23.12.2026).
  const second = bar.locator(".tabs");
  if (await second.count()) {
    const at = (await second.first().boundingBox())!;
    expect(Math.abs(at.y + at.height - (box.y + HEIGHT - 1)), path).toBeLessThan(1.5);
    for (const middle of await wordsMiddles(bar.locator(".tabs button")))
      expect(Math.abs(middle - (box.y + (HEIGHT - 1) / 2)), path).toBeLessThan(2);
    for (const middle of await wordsMiddles(bar.locator(".switch")))
      expect(Math.abs(middle - (box.y + (HEIGHT - 1) / 2)), path).toBeLessThan(2);
  }
  return { box, controls: middles.length };
}

test("one line of one height stands under the tabs of a section on every tab", async ({ page }) => {
  await waitForServer(page);
  await registerUser(page, uniqueEmail("subbar"), "Анна", "Петрова");
  const s = await createCompany(page);
  // An application that is off has no section and no dashboard (customer's decision of 26.12.2026).
  for (const application of ["service", "tyres", "warehouse"])
    await ok(page, "POST", `/c/${s.cmp}/modules/${application}/connect`, { locations: [s.location] });

  const finance = ["/finance?tab=money", "/finance?tab=accounts", "/finance?tab=settlements", "/finance?tab=articles", "/finance?tab=drafts", "/orders"];
  const rentals = ["/rentals?tab=schedule", "/rentals?tab=rentals", "/rentals?tab=services", "/rentals?tab=park", "/rentals?tab=catalog"];
  const service = ["/service?tab=work", "/service?tab=zones", "/service?tab=catalog", "/service?tab=catalog&list=rates", "/service?tab=settings"];
  const tyres = ["/tyres", "/tyres?tab=visits", "/tyres?tab=prices", "/tyres?tab=settings"];
  // «Productivity», the company and the settings have the same line (customer's decision of
  // 23.12.2026): one look in every section, even where the line is empty for now.
  const productivity = ["/dashboards", "/tasks"];
  const own = ["/company", "/company/locations", "/company/apps", "/company/tags"];
  const settings = ["/settings"];
  // The line of the tabs of a section has the same room over the search as under it (customer's
  // remark of 31.12.2026): it begins right under the top bar and is as high as the line under it.
  for (const path of ["/company", "/finance?tab=money", "/dashboards"]) {
    await page.goto(`${s.base}${path}`);
    const first = page.locator(".tabs-bar:not(.second)").first();
    const search = first.locator(".section-search input");
    await expect(search).toBeVisible();
    const [barBox, searchBox, topBox] = [(await first.boundingBox())!, (await search.boundingBox())!, (await page.locator("header").first().boundingBox())!];
    const over = searchBox.y - (topBox.y + topBox.height);
    const under = barBox.y + barBox.height - (searchBox.y + searchBox.height);
    expect(Math.abs(over - under)).toBeLessThan(2.5);
    expect(Math.abs(barBox.height - (await page.getByTestId("sub-bar").boundingBox())!.height)).toBeLessThan(2.5);
  }
  for (const section of [finance, rentals, service, tyres, productivity, own, settings]) {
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
  for (const path of ["/vehicles", "/clients", "/documents", "/documents/templates"]) {
    await page.goto(`${s.base}${path}`);
    const second = page.locator(".tabs-bar.second");
    await expect(second).toBeVisible();
    const [tabs, box] = [(await page.locator(".tabs-bar").first().boundingBox())!, (await second.boundingBox())!];
    expect(Math.abs(box.y - (tabs.y + tabs.height)), path).toBeLessThan(1);
    expect(Math.abs(box.height - HEIGHT), path).toBeLessThan(1);
    await expect(second.locator(":is(button, a.button):not(.icon-button, [role=tab]) svg"), path).toHaveCount(0);
    // Their words too stand in the middle of the line.
    for (const middle of await wordsMiddles(second.locator(".tabs button")))
      expect(Math.abs(middle - (box.y + (HEIGHT - 1) / 2)), path).toBeLessThan(2);
  }

  // The pages of those sections carry no heading that repeats the tab, and no buttons at the
  // side or over the list: the dashboards and the lists of the tasks are tabs of the line, what
  // is pressed stands at its right end.
  const bar = page.getByTestId("sub-bar");
  await page.goto(`${s.base}/dashboards`);
  await expect(bar.locator(".tabs").getByRole("button", { name: t("reports.dashboard_overview"), exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("heading", { name: t("nav.dashboards"), exact: true })).toHaveCount(0);
  await expect(bar.locator(".section-actions").getByRole("button", { name: t("reports.xlsx"), exact: true })).toBeVisible();
  await expect(bar.locator(".section-actions").getByRole("button", { name: t("reports.print"), exact: true })).toBeVisible();
  await expect(page.locator(".actions").getByRole("button", { name: t("reports.xlsx"), exact: true })).toHaveCount(0);
  await bar.locator(".tabs").getByRole("button", { name: t("reports.dashboard_warehouse"), exact: true }).click();
  await expect(bar.locator(".section-actions").getByRole("button", { name: t("reports.xlsx"), exact: true })).toBeVisible();
  await expect(bar.locator(".section-actions").getByRole("button")).toHaveCount(1);
  await page.goto(`${s.base}/tasks`);
  await expect(bar.locator(".tabs").getByRole("button", { name: t("tasks.tab_mine"), exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("heading", { name: t("nav.tasks"), exact: true })).toHaveCount(0);
  await page.goto(`${s.base}/company/locations`);
  await expect(bar.locator(".section-actions").getByRole("button", { name: t("locations.create_title"), exact: true })).toBeVisible();
  await page.goto(`${s.base}/company`);
  // The name and the id of the company stand in the line; its card is as wide as the page and
  // does not repeat them (customer's remarks of 23.12.2026 and 29.12.2026).
  await expect(bar.getByRole("heading", { level: 1 })).toHaveText("Тест Аренда");
  await expect(bar.locator(".bar-title")).toContainText(/CMP-[A-Z0-9]+/);
  const about = page.locator(".card", { has: page.locator(".company-card") });
  await expect(about.getByRole("heading")).toHaveCount(0);
  await expect(about).not.toContainText("CMP-");
  await expect(about).not.toContainText(t("company.actual_address"));
  const [aboutAt, barAt] = [(await about.boundingBox())!, (await bar.boundingBox())!];
  expect(Math.abs(aboutAt.width - barAt.width)).toBeLessThan(3);
  // No three dots in the card: the pencil stands by the name, and the icon of the exit, named
  // «Change the company», at the right end of the line; no search of the whole company in the
  // header.
  await expect(page.getByTestId("company-menu")).toHaveCount(0);
  await expect(bar.locator(".bar-title").getByRole("button", { name: t("common.edit"), exact: true })).toBeVisible();
  const leave = bar.getByRole("button", { name: t("company.switch"), exact: true });
  await expect(leave).toHaveClass(/icon-button/);
  await expect(bar.getByRole("button", { name: t("company.leave"), exact: true })).toHaveCount(0);
  expect((await leave.boundingBox())!.x + (await leave.boundingBox())!.width).toBeGreaterThan(barAt.x + barAt.width - 3);
  await expect(page.locator(".topbar-search")).toHaveCount(0);
  // The pencil turns the card into its fields, two in a line with a caption above each, the
  // logo at the right of the card; cancelling returns the card.
  await bar.locator(".bar-title").getByRole("button", { name: t("common.edit"), exact: true }).click();
  // The card is changed in a window over the page (customer's decision of 01.01.2027).
  const changing = page.getByRole("dialog", { name: t("company.tab_about"), exact: true });
  await expect(changing.getByTestId("company-window")).toBeVisible();
  // The main currency is not here: it is set in «Finance», beside the balance (30.12.2026).
  await expect(page.getByLabel(t("companies.main_currency"))).toHaveCount(0);
  const website = page.getByLabel(t("company.website"), { exact: true });
  await expect(website).toBeVisible();
  const [fieldNameAt, logoAt] = [
    (await page.getByLabel(t("company.name"), { exact: true }).boundingBox())!,
    (await page.locator(".company-logo-edit").boundingBox())!,
  ];
  // A long field and a short one share a line: the name with the country, the legal name with
  // the legal form; the description under them takes the whole width of the form; the site is
  // shorter (customer's remark of 01.01.2027).
  {
    const at = async (key: string) => (await page.getByLabel(t(key), { exact: true }).boundingBox())!;
    const [legalName, description, country, legalForm, site] = [
      await at("company.legal_name"), await at("company.description"),
      // The name of a choice carries what is chosen, so it is not looked for word for word.
      (await page.getByLabel(t("company.country")).boundingBox())!,
      await at("company.legal_form"), await at("company.website"),
    ];
    expect(Math.abs(country.y - fieldNameAt.y)).toBeLessThan(3);
    expect(country.x).toBeGreaterThan(fieldNameAt.x + fieldNameAt.width);
    expect(fieldNameAt.width).toBeGreaterThan(country.width * 1.5);
    expect(Math.abs(legalName.y - legalForm.y)).toBeLessThan(3);
    expect(Math.abs(legalName.width - fieldNameAt.width)).toBeLessThan(3);
    expect(Math.abs(legalForm.width - country.width)).toBeLessThan(3);
    expect(description.y).toBeGreaterThan(legalName.y + legalName.height);
    expect(description.width).toBeGreaterThan(fieldNameAt.width + country.width);
    expect(description.width).toBeLessThan(640);
    expect(site.width).toBeLessThan(description.width - 100);
    await expect(page.getByLabel(t("company.email"), { exact: true })).toHaveCount(0);
    // With no details and no number there is no row — only the button that adds one
    // (customer's decision of 01.01.2027).
    await expect(page.getByLabel(t("company.identifier_type"), { exact: true })).toHaveCount(0);
    await expect(page.getByTestId("company-contact")).toHaveCount(0);
    await page.getByRole("button", { name: t("company.identifier_add"), exact: true }).click();
    const [whose, number] = [await at("company.identifier_type"), await at("company.identifier_value")];
    expect(Math.abs(whose.y - number.y)).toBeLessThan(3);
    expect(number.width).toBeGreaterThan(whose.width * 1.5);
    expect(whose.width + number.width).toBeLessThan(description.width / 2);
    await expect(page.getByLabel(t("company.actual_address"))).toHaveCount(0);
    expect((await at("company.legal_address")).width).toBeGreaterThan(description.width - 3);
    // What files a picture may be is said under the «i», not printed all the time.
    const picture = page.locator(".company-logo-edit");
    await expect(picture.getByText(t("images.hint"))).toHaveCount(0);
    await picture.getByRole("note").hover();
    await expect(page.locator(".info-pop")).toHaveText(t("images.hint"));
  }
  expect(logoAt.x).toBeGreaterThan(fieldNameAt.x + fieldNameAt.width);
  expect(fieldNameAt.y).toBeLessThan((await website.boundingBox())!.y);
  await page.locator(".company-card-end > .actions").getByRole("button", { name: t("common.cancel"), exact: true }).click();
  // Nothing is filled yet, so the card is empty: the time zone is not a line of it any more.
  await expect(page.locator(".company-card")).toHaveCount(1);
  await expect(page.locator(".company-logo-edit")).toHaveCount(0);
  // The public card is put together in a window of its own (customer's decision of 31.12.2026):
  // a filled field is added by its plus, moved and taken out, and the card shows at once how
  // others find the company. The form of the card has no ticks.
  await bar.locator(".bar-title").getByRole("button", { name: t("common.edit"), exact: true }).click();
  await page.getByLabel(t("company.legal_name"), { exact: true }).fill("ООО Тест Аренда");
  // A contact of the company: its kind is chosen from a list, then the contact itself; whose it
  // is may be left empty (customer's decisions of 01.01.2027).
  const addContact = page.getByRole("button", { name: t("company.contact_add"), exact: true });
  const kind = (n: number) => page.getByLabel(`${t("company.contact_kind")} ${n}`, { exact: true });
  const contact = (n: number) => page.getByLabel(`${t("company.contact_value")} ${n}`, { exact: true });
  const whose = (n: number) => page.getByLabel(`${t("company.contact_label")} ${n}`, { exact: true });
  await expect(addContact).toHaveClass(/small-button/);
  await addContact.click();
  await expect(kind(1).locator("option")).toContainText([t("company.phone"), t("company.email"), t("company.fax"), "WhatsApp", "Telegram", "LINE"]);
  await kind(1).selectOption("email");
  await contact(1).fill("office@example.com");
  await expect(page.locator(".company-card input[type=checkbox]")).toHaveCount(0);
  await page.getByRole("button", { name: t("common.save"), exact: true }).click();
  await expect(page.locator("dl.facts-view")).toContainText("ООО Тест Аренда");
  // The button stands only while the card is being changed, beside «Save» and «Cancel»; the
  // line above holds then neither the requests nor the change of the company (31.12.2026).
  const publicCard = page.getByRole("button", { name: t("company.public_card"), exact: true });
  await expect(publicCard).toHaveCount(0);
  await expect(leave).toBeVisible();
  await bar.locator(".bar-title").getByRole("button", { name: t("common.edit"), exact: true }).click();
  // The sign beside the title of the window turns it into the page: the card itself becomes
  // the form, as on a phone.
  await changing.getByRole("button", { name: t("cards.open_page"), exact: true }).click();
  await expect(changing).toHaveCount(0);
  await expect(leave).toHaveCount(0);
  await expect(bar.getByRole("link", { name: t("links.incoming_title"), exact: true })).toHaveCount(0);
  await expect(page.locator(".company-card-end > .actions").getByRole("button")).toHaveText([t("common.save"), t("common.cancel"), t("company.public_card")]);
  // «Save» and «Cancel» stand at the left, the card in the search — at the right edge of the
  // form, in the same line (customer's remarks of 01.01.2027).
  {
    const at = async (name: string) => (await page.locator(".company-card-end > .actions").getByRole("button", { name, exact: true }).boundingBox())!;
    const [save, cancel, card, form, picture] = [
      await at(t("common.save")), await at(t("common.cancel")), await at(t("company.public_card")),
      (await page.locator("form.company-card").boundingBox())!, (await page.locator(".company-logo-edit").boundingBox())!,
    ];
    expect(Math.abs(card.y - cancel.y)).toBeLessThan(3);
    // At the very right edge of the form, under the picture, as far from it as «Save» from
    // the left one; lower than the picture.
    expect(Math.abs(form.x + form.width - (card.x + card.width) - (save.x - form.x))).toBeLessThan(3);
    expect(card.x).toBeGreaterThan(picture.x);
    expect(card.y).toBeGreaterThan(picture.y + picture.height - 1);
    await page.locator(".company-card-end > .actions").scrollIntoViewIfNeeded();
  }
  // A contact is named by whose it is, details by their own name.
  const addDetails = page.getByRole("button", { name: t("company.identifier_add"), exact: true });
  await expect(contact(1)).toHaveValue("office@example.com");
  await addContact.click();
  await contact(2).fill("+66 81 000 0000");
  await whose(2).fill("Директор");
  await addContact.click();
  await kind(3).selectOption("whatsapp");
  await contact(3).fill("+66 82 000 0000");
  await addContact.click();
  await kind(4).selectOption("fax");
  await contact(4).fill("+66 2 000 0002");
  await addDetails.click();
  await page.getByLabel(t("company.identifier_type"), { exact: true }).fill("ИНН");
  await page.getByLabel(t("company.identifier_value"), { exact: true }).fill("7701234567");
  // «Add details» stands beside an odd row, in the free half of its line.
  {
    const [field, button] = [(await page.getByLabel(t("company.identifier_value"), { exact: true }).boundingBox())!, (await addDetails.boundingBox())!];
    expect(button.x).toBeGreaterThan(field.x + field.width);
    expect(button.y).toBeLessThan(field.y + field.height);
  }
  // A contact takes a line: its kind, the contact, whose it is, the bin; «Add a contact» under.
  {
    const [a, b, c, button] = [(await kind(2).boundingBox())!, (await contact(2).boundingBox())!, (await whose(2).boundingBox())!, (await addContact.boundingBox())!];
    expect(Math.abs(a.y - b.y)).toBeLessThan(3);
    expect(b.x).toBeGreaterThan(a.x + a.width);
    expect(c.x).toBeGreaterThan(b.x + b.width);
    expect(button.y).toBeGreaterThan((await contact(4).boundingBox())!.y);
  }
  // A row of a contact or of details is taken out by its bin; the last row goes too.
  await addDetails.click();
  await page.getByLabel(`${t("company.identifier_value")} 2`, { exact: true }).fill("999");
  await page.getByRole("button", { name: new RegExp(`^${t("company.row_remove")}: .* 2$`) }).first().click();
  await expect(page.getByLabel(`${t("company.identifier_value")} 2`, { exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: `${t("company.row_remove")}: ${t("company.contact")} 4`, exact: true }).click();
  await expect(contact(4)).toHaveCount(0);
  await expect(contact(3)).toHaveValue("+66 82 000 0000");
  await page.getByRole("button", { name: t("common.save"), exact: true }).click();
  await expect(page.locator("dl.facts-view")).toContainText("7701234567");
  // The card names a contact by whose it is, or by its kind.
  await expect(page.locator("dl.facts-view")).toContainText(/Директор\s*\+66 81 000 0000/);
  await expect(page.locator("dl.facts-view")).toContainText(/WhatsApp\s*\+66 82 000 0000/);
  await expect(page.locator("dl.facts-view")).not.toContainText("+66 2 000 0002");
  await bar.locator(".bar-title").getByRole("button", { name: t("common.edit"), exact: true }).click();
  await expect(changing.getByTestId("company-window")).toBeVisible();
  // Where the field is too short for the name of a kind, the name shows under the pointer.
  // Where what is chosen does not fit its field, its full name shows under the pointer; where
  // it fits, there is none.
  {
    const kind = page.locator(`select[aria-label="${t("company.contact_kind")} 3"]`);
    await kind.hover();
    await expect(kind).not.toHaveAttribute("title");
    await kind.selectOption("facebook_messenger");
    await page.mouse.move(5, 5);
    await kind.hover();
    await expect(kind).toHaveAttribute("title", "Facebook Messenger");
    // The list opens above its field where there is no room below: it is all on the screen.
    await page.setViewportSize({ width: 1280, height: 600 });
    await kind.scrollIntoViewIfNeeded();
    await kind.click();
    const list = page.getByRole("listbox");
    await expect(list).toBeVisible();
    const [box, field] = [(await list.boundingBox())!, (await kind.boundingBox())!];
    expect(box.y).toBeGreaterThanOrEqual(0);
    expect(box.y + box.height).toBeLessThanOrEqual(600);
    expect(box.y + box.height).toBeLessThanOrEqual(field.y + 1);
    await page.keyboard.press("Escape");
    // Where neither side has the room for the whole list, it is as high as the larger one.
    await page.setViewportSize({ width: 1280, height: 300 });
    await kind.scrollIntoViewIfNeeded();
    await kind.click();
    await expect(list).toBeVisible();
    const low = (await list.boundingBox())!;
    expect(low.y).toBeGreaterThanOrEqual(0);
    expect(low.y + low.height).toBeLessThanOrEqual(300);
    await page.keyboard.press("Escape");
    await page.setViewportSize({ width: 1280, height: 720 });
    await kind.selectOption("whatsapp");
  }
  await publicCard.click();
  const found = page.getByRole("dialog", { name: t("company.public_card"), exact: true });
  const shown = found.getByTestId("search-card");
  await expect(shown).toContainText("Тест Аренда");
  await expect(shown).toContainText(/CMP-[A-Z0-9]+/);
  await expect(shown).not.toContainText("office@example.com");
  // The country of registration is added by choice, as the other fields (31.12.2026).
  await expect(found.getByRole("button", { name: `+ ${t("company.country")}`, exact: true })).toBeVisible();
  // What is not filled cannot be added.
  await expect(found.getByRole("button", { name: `+ ${t("company.website")}`, exact: true })).toBeDisabled();
  await found.getByRole("button", { name: `+ ${t("company.legal_name")}`, exact: true }).click();
  // Every contact is put into the card by itself (customer's decision of 01.01.2027).
  const fact = (text: string) => shown.locator(".search-card-fact", { hasText: text });
  await expect(found.getByRole("button", { name: "+ WhatsApp: +66 82 000 0000", exact: true })).toBeVisible();
  await found.getByRole("button", { name: `+ ${t("company.email")}: office@example.com`, exact: true }).click();
  await expect(shown.locator(".search-card-fact")).toContainText(["ООО Тест Аренда", "office@example.com"]);
  // A field is dragged over another and takes its place (customer's decision of 31.12.2026).
  const drag = async (from: string, x: number, y: number) => {
    const at = (await shown.getByTestId(from).boundingBox())!;
    await page.mouse.move(at.x + 30, at.y + at.height / 2);
    await page.mouse.down();
    await page.mouse.move(x, y, { steps: 8 });
    await page.mouse.up();
  };
  {
    const first = (await shown.getByTestId("public-legal_name").boundingBox())!;
    await drag((await fact("office@example.com").getAttribute("data-testid"))!, first.x + 40, first.y + 4);
  }
  await expect(shown.locator(".search-card-fact")).toContainText(["office@example.com", "ООО Тест Аренда"]);
  // The fields stand beside the picture in a column as high as the picture.
  {
    const [picture, facts] = [(await shown.locator(".avatar").boundingBox())!, (await shown.locator(".search-card-facts").boundingBox())!];
    expect(facts.x).toBeGreaterThan(picture.x + picture.width);
    expect(picture.width).toBeGreaterThan(200);
    expect(Math.abs(facts.height - picture.height)).toBeLessThan(3);
  }
  await found.getByRole("button", { name: "+ Директор: +66 81 000 0000", exact: true }).click();
  // Every detail is put into the card by itself, as a contact (customer's decision of
  // 01.01.2027): all of them together are not offered.
  await expect(found.getByRole("button", { name: `+ ${t("company.identifiers")}`, exact: true })).toHaveCount(0);
  await found.getByRole("button", { name: "+ ИНН: 7701234567", exact: true }).click();
  // What does not fit the height of the picture begins the next column: three fields stand
  // under the name and the ID, the fourth beside them, not lower than the picture.
  {
    const at = async (text: string) => (await fact(text).boundingBox())!;
    const [picture, first, third, fourth] = [(await shown.locator(".avatar").boundingBox())!, await at("office@example.com"), await at("+66 81 000 0000"), await at("7701234567")];
    expect(third.y + third.height).toBeLessThanOrEqual(picture.y + picture.height + 1);
    expect(fourth.x).toBeGreaterThan(first.x + first.width - 1);
    expect(fourth.y).toBeLessThan(first.y);
  }
  await expect(fact("+66 81 000 0000")).toHaveText(/Директор\s*\+66 81 000 0000/);
  await expect(fact("7701234567")).toHaveText(/ИНН\s*7701234567/);
  await expect(fact("7701234567")).not.toContainText(t("company.identifiers"));
  // At rest the card is seen as others find it: a cross shows under the pointer only.
  await page.mouse.move(5, 5);
  await expect(fact("+66 81 000 0000").getByRole("button")).toHaveCSS("opacity", "0");
  await fact("+66 81 000 0000").hover();
  await expect(fact("+66 81 000 0000").getByRole("button")).toHaveCSS("opacity", "1");
  await found.getByRole("button", { name: t("common.save"), exact: true }).click();
  await expect(found).toHaveCount(0);
  // Opened again, the card stands as it was put together; a field is taken out by its cross.
  await publicCard.click();
  await expect(shown.locator(".search-card-fact")).toContainText(["office@example.com", "ООО Тест Аренда", "+66 81 000 0000", "7701234567"]);
  await found.getByRole("button", { name: `${t("company.public_card_remove")}: ${t("company.email")}: office@example.com`, exact: true }).click();
  await expect(shown).not.toContainText("office@example.com");
  await expect(found.getByRole("button", { name: `+ ${t("company.email")}: office@example.com`, exact: true })).toBeEnabled();
  await page.keyboard.press("Escape");
  // Saved with nothing changed is saved all the same — the card and the form close, and no
  // error is shown (customer's remark of 01.01.2027).
  await publicCard.click();
  await found.getByRole("button", { name: t("common.save"), exact: true }).click();
  await expect(found).toHaveCount(0);
  await expect(page.getByRole("alert")).toHaveCount(0);
  await page.locator(".company-card-end > .actions").getByRole("button", { name: t("common.save"), exact: true }).click();
  await expect(page.locator(".company-card-end > .actions")).toHaveCount(0);
  await expect(page.getByRole("alert")).toHaveCount(0);
  // The settings hold nothing of it — but the time zone of the company: it is a setting, not
  // a fact of the card (customer's decision of 01.01.2027).
  await expect(page.locator(".company-card")).not.toContainText(t("companies.timezone"));
  await bar.locator(".bar-title").getByRole("button", { name: t("common.edit"), exact: true }).click();
  await expect(page.locator(".company-card").getByLabel(t("companies.timezone"))).toHaveCount(0);
  await page.locator(".company-card-end > .actions").getByRole("button", { name: t("common.cancel"), exact: true }).click();
  await page.goto(`${s.base}/settings`);
  await expect(page.getByRole("main")).not.toContainText(t("company.public_card"));
  // The history names an identifier as it is written, not as it is stored.
  await expect(page.getByRole("main")).toContainText("ИНН: 7701234567");
  await expect(page.getByRole("main")).not.toContainText('"type"');
  const zone = page.getByTestId("company-timezone");
  await expect(zone.getByRole("button", { name: t("common.save"), exact: true })).toHaveCount(0);
  await zone.getByLabel(t("companies.timezone")).selectOption("Asia/Tokyo");
  await zone.getByRole("button", { name: t("common.save"), exact: true }).click();
  await expect(zone.getByRole("button", { name: t("common.save"), exact: true })).toHaveCount(0);
  await page.reload();
  await expect(page.getByTestId("company-timezone").getByLabel(t("companies.timezone"))).toHaveValue("Asia/Tokyo");
  await page.goto(`${s.base}/company`);
  await leave.hover();
  // The notifications search themselves too.
  await page.goto(`${s.base}/notifications`);
  await expect(page.locator(".page").getByRole("searchbox", { name: t("search.section_placeholder"), exact: true })).toBeVisible();
  await page.goto(`${s.base}/trips`);
  await expect(page.locator(".topbar-search")).toHaveCount(0);
  await page.goto(`${s.base}/company`);
  const titleAt = (await bar.locator(".bar-title h1").boundingBox())!;
  expect(Math.abs(titleAt.y + titleAt.height / 2 - (barAt.y + 28))).toBeLessThan(3);
  await expect(page.locator(".side-actions")).toHaveCount(0);
  await page.goto(`${s.base}/documents`);
  await expect(page.getByRole("heading", { name: t("nav.documents"), exact: true })).toHaveCount(0);
  await expect(bar.getByRole("combobox", { name: t("documents.show"), exact: true }).locator("option:checked")).toHaveText(t("documents.show_active"));
  // The choice begins where the words of the tabs begin, is as wide as its words and is not
  // bold (customer's remarks of 30.12.2026).
  {
    const pick = page.getByRole("combobox", { name: t("documents.show"), exact: true });
    const [pickAt, lineAt] = [(await pick.boundingBox())!, (await page.locator(".tabs-bar").first().boundingBox())!];
    expect(Math.abs(pickAt.x - (lineAt.x + 16))).toBeLessThan(2);
    expect(pickAt.width).toBeLessThan(220);
    expect(await pick.evaluate((el) => getComputedStyle(el).fontWeight)).toBe("400");
  }
  // «Documents» and «Templates» are tabs of the line under the tabs of the company, and the
  // open one has a line of its own under it (customer's decision of 24.12.2026): the choice of
  // the list and, at the right end, the button that adds a document in a window; the same place
  // holds the tabs of the templates. Under the line is the list alone.
  const pages = page.locator(".tabs-bar.second");
  await expect(pages.getByRole("tab")).toHaveText([t("nav.documents"), t("documents.templates")]);
  const [pagesAt, thirdAt] = [(await pages.boundingBox())!, (await bar.boundingBox())!];
  expect(Math.abs(thirdAt.y - (pagesAt.y + pagesAt.height))).toBeLessThan(1);
  expect(Math.abs(thirdAt.height - HEIGHT)).toBeLessThan(1);
  await pages.getByRole("tab", { name: t("documents.templates"), exact: true }).click();
  await expect(bar.getByRole("tab")).toHaveText([t("documents.own_templates"), t("documents.starting_templates"), t("documents.kind_methods")]);
  for (const name of ["documents.own_templates", "documents.starting_templates", "documents.kind_methods"]) {
    await bar.getByRole("tab", { name: t(name), exact: true }).click();
    const at = (await bar.boundingBox())!;
    expect(Math.abs(at.y - thirdAt.y), name).toBeLessThan(1);
    expect(Math.abs(at.height - HEIGHT), name).toBeLessThan(1);
  }
  await pages.getByRole("tab", { name: t("nav.documents"), exact: true }).click();
  const addDocument = bar.locator(".section-actions").getByRole("button", { name: t("documents.new"), exact: true });
  await expect(page.getByLabel(t("documents.title"))).toHaveCount(0);
  await expect(page.locator("form.stack")).toHaveCount(0);
  await addDocument.click();
  const adding = page.locator("dialog.modal");
  await expect(adding).toContainText(t("documents.new"));
  await expect(adding.getByLabel(t("documents.title"))).toBeVisible();
  // The window is roomy; the kind and the name share its first line, the date and the file the
  // second, the term and its warning the third (customer's remark of 23.12.2026).
  expect((await adding.boundingBox())!.width).toBeGreaterThan(700);
  const fieldAt = async (key: string) => (await adding.locator(".field").filter({ hasText: t(key) }).first().boundingBox())!;
  const [kindAt, nameAt, dayAt, fileAt, untilAt, warnAt] = await Promise.all(
    ["documents.kind", "documents.title", "documents.date", "documents.file", "documents.valid_until", "documents.warn_days"].map(fieldAt),
  );
  for (const [left, right] of [[kindAt, nameAt], [dayAt, fileAt], [untilAt, warnAt]]) {
    expect(Math.abs(left.y - right.y)).toBeLessThan(2);
    expect(left.x).toBeLessThan(right.x);
    expect(Math.abs(left.width - right.width)).toBeLessThan(2);
  }
  expect(kindAt.y).toBeLessThan(dayAt.y);
  expect(dayAt.y).toBeLessThan(untilAt.y);
  // The calendar of a field of a window is shown whole, over the page, not cut by the window.
  for (const [index, key] of ["documents.date", "documents.valid_until"].entries()) {
    const opener = adding.locator(".field").filter({ hasText: t(key) }).first().getByRole("button", { name: t("period.choose") });
    await opener.click();
    const pop = adding.locator(".period-pop");
    await expect(pop).toBeVisible();
    const whole = await pop.evaluate((el) => {
      const box = el.getBoundingClientRect();
      const inside = (x: number, y: number) => el.contains(document.elementFromPoint(x, y));
      return {
        onScreen: box.left >= 0 && box.top >= 0 && box.right <= innerWidth && box.bottom <= innerHeight,
        corners: [inside(box.left + 3, box.top + 3), inside(box.right - 3, box.top + 3), inside(box.left + 3, box.bottom - 3), inside(box.right - 3, box.bottom - 3)],
        width: Math.round(box.width),
      };
    });
    expect(whole).toEqual({ onScreen: true, corners: [true, true, true, true], width: 330 });
    await opener.click();
    await expect(pop).toHaveCount(0);
  }
  await expect(adding).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(adding).toHaveCount(0);
  await page.goto(`${s.base}/company/tags`);
  await expect(bar.locator(".section-actions").getByRole("button", { name: t("tags.new"), exact: true })).toBeVisible();
  await expect(bar.locator(".section-actions").getByRole("button", { name: t("tags.group_new"), exact: true })).toBeVisible();
  await expect(page.locator(".side-actions")).toHaveCount(0);
  await page.goto(`${s.base}/settings`);
  await expect(bar).toBeVisible();

  // The buttons that begin a record are of one look and stand at the right end of the line
  // (customer's remark of 23.12.2026): «New order» is not filled, «Add a receipt» is not at the left.
  await page.goto(`${s.base}/orders`);
  const line = page.getByTestId("sub-bar");
  const newOrder = page.getByTestId("new-order");
  await expect(line.locator(".section-actions").getByTestId("new-order")).toBeVisible();
  // The switch at the left of the line begins where the words of the tabs begin.
  {
    const [first, lineAt] = [(await line.locator(".switch").first().boundingBox())!, (await line.boundingBox())!];
    expect(Math.abs(first.x - (lineAt.x + 16))).toBeLessThan(2);
  }
  const lookOf = (control: Locator) =>
    control.evaluate((el) => {
      const c = getComputedStyle(el);
      return [c.backgroundColor, c.color, c.borderTopColor, c.paddingTop, c.paddingLeft, c.fontSize, c.height].join(" | ");
    });
  const [lineAt, orderAt] = [(await line.boundingBox())!, (await newOrder.boundingBox())!];
  expect(Math.abs(orderAt.x + orderAt.width - (lineAt.x + lineAt.width))).toBeLessThan(2);
  await expect(newOrder.locator("svg")).toHaveCount(0);
  await expect(newOrder).not.toContainText("+");
  await page.mouse.move(640, 600);
  const orderLook = await lookOf(newOrder);
  await page.goto(`${s.base}/finance?tab=drafts`);
  const receipt = line.locator(".section-actions label.button");
  await expect(receipt).toContainText(t("drafts.add"));
  const receiptAt = (await receipt.boundingBox())!;
  expect(Math.abs(receiptAt.x + receiptAt.width - (lineAt.x + lineAt.width))).toBeLessThan(2);
  expect(await lookOf(receipt)).toBe(orderLook);
  await page.goto(`${s.base}/finance?tab=money`);
  expect(await lookOf(line.locator(".section-actions").locator("button, a.button").first())).toBe(orderLook);

  // The name of a section, shown beside its icon in the menu, lies over the page, not under
  // its lists (customer's remark of 23.12.2026).
  await page.goto(`${s.base}/rentals?tab=rentals`);
  await expect(line).toBeVisible();
  expect(Number(await page.locator(".rail").evaluate((el) => getComputedStyle(el).zIndex))).toBeGreaterThan(20);
  await page.locator(".rail-item.active").hover();
  // The catalogue has no tabs of its own: its three buttons stand in the line (customer's
  // decision of 02.01.2027).
  await page.goto(`${s.base}/rentals?tab=catalog`);
  await expect(line.locator(".section-actions")).toBeVisible();
});
