import { expect, test, type Page } from "@playwright/test";

import { bangkokIso, createCompany, ok, registerUser, uniqueEmail, waitForServer } from "../lib/api";
import { t } from "../lib/i18n";

// Customer's decisions of 17.11.2026. Tags of the company — made with the right, with a colour —
// are put on records of any section and find them together on the page of the tag; a personal
// tag is made by any employee for themself and is drawn in another shape.

// One button makes a tag of any kind: «My tag» is chosen among the groups in the form
// (customer's decision of 06.12.2026).
async function makeTag(page: Page, place: string, name: string, color: string) {
  await expect(page.getByRole("button", { name: t("tags.new_personal"), exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: t("tags.new"), exact: true }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel(t("tags.name")).fill(name);
  // «My tag» stands first and is chosen at first.
  await expect(dialog.getByLabel(t("tags.group")).locator("option")).toHaveText([t("tags.new_personal"), t("tags.no_group")]);
  await expect(dialog.getByLabel(t("tags.group")).locator("option:checked")).toHaveText(t("tags.new_personal"));
  await dialog.getByLabel(t("tags.group")).selectOption({ label: place });
  await dialog.getByRole("radio", { name: t(`tags.color_${color}`), exact: true }).click();
  await dialog.getByRole("button", { name: t("common.save"), exact: true }).click();
  await expect(dialog).toHaveCount(0);
}

/** Opens the window of the tags of the record shown and presses the given tags there. */
async function choose(page: Page, names: string[]) {
  await page.getByRole("button", { name: t("tags.change"), exact: true }).click();
  const dialog = page.getByRole("dialog");
  for (const name of names) await dialog.getByRole("button", { name, exact: true }).click();
  await dialog.getByRole("button", { name: t("common.save"), exact: true }).click();
  await expect(dialog).toHaveCount(0);
}

test("tags of the company and personal tags are put on records and find them together", async ({ page }) => {
  await waitForServer(page);
  await registerUser(page, uniqueEmail("tags"), "Анна", "Петрова");
  const s = await createCompany(page);

  // The tab «Tags» of the company: a tag of the company and a personal one.
  await page.goto(`${s.base}/company`);
  await page.getByRole("tab", { name: t("company.tab_tags"), exact: true }).click();
  await expect(page).toHaveURL(/\/company\/tags$/);
  await expect(page.getByText(t("tags.none"), { exact: true })).toBeVisible();
  await makeTag(page, t("tags.no_group"), "VIP", "red");
  await makeTag(page, t("tags.new_personal"), "Проверить", "green");
  const rows = page.locator(".tag-rows li");
  await expect(rows).toHaveCount(2);
  await expect(rows.filter({ hasText: "VIP" })).toContainText(t("tags.count", { count: 0 }));
  // The two are drawn differently.
  await expect(rows.filter({ hasText: "VIP" }).locator(".tag-chip")).not.toHaveClass(/personal/);
  await expect(rows.filter({ hasText: "Проверить" }).locator(".tag-chip")).toHaveClass(/personal/);

  // Put on a client and on a vehicle from their cards.
  await page.goto(`${s.base}/clients/${s.client}`);
  await choose(page, ["VIP"]);
  await expect(page.locator(".tags-line .tag-chip")).toHaveText(["VIP"]);
  await page.goto(`${s.base}/vehicles/${s.vehicle}`);
  // While a record has no tag, the button says in full what it does.
  await expect(page.getByRole("button", { name: t("tags.change"), exact: true })).toHaveText(t("tags.add_first"));
  await choose(page, ["VIP", "Проверить"]);
  await expect(page.locator(".tags-line .tag-chip")).toHaveText(["VIP", "Проверить"]);

  // The tag leads to everything it is put on, by sections.
  await page.locator(".tags-line").getByRole("link", { name: "VIP", exact: true }).click();
  await expect(page).toHaveURL(/\/company\/tags\/[0-9a-f-]+$/);
  const group = (kind: string) => page.locator("section.card", { has: page.getByRole("heading", { name: t(`search.kind_${kind}`), exact: true }) });
  await expect(group("client").getByRole("link")).toHaveCount(1);
  await expect(group("vehicle").getByRole("link", { name: "Toyota Yaris" })).toBeVisible();

  // The contacts (customer's decisions of 28.11.2026): the tags stand in the rows of the lists
  // of the clients, the investors and the counterparties, and the lists are filtered by them;
  // an investor carries tags as the others do.
  const phone = [{ kind: "phone", value: "+66 80 111 2222" }];
  const cmpPath = new URL(page.url()).pathname.match(/^\/c\/([^/]+)/)?.[1] ?? "";
  await ok(page, "POST", `/c/${cmpPath}/clients`, { kind: "company", company_name: "Plain Client", contacts: phone });
  const investor = (
    (await ok(page, "POST", `/c/${cmpPath}/investors`, { kind: "company", company_name: "Tagged Capital", contacts: phone }))
      .counterparty as { id: string }
  ).id;
  await ok(page, "POST", `/c/${cmpPath}/investors`, { kind: "company", company_name: "Plain Capital", contacts: phone });
  await page.goto(`${s.base}/clients`);
  await expect(page.locator("table tbody tr")).toHaveCount(2);
  await expect(page.locator("table tbody tr .row-tags .tag-chip")).toHaveText(["VIP"]);
  // The tags are a column; its heading opens the filter (customer's remark of 03.12.2026).
  await page.getByTestId("tag-filter").getByRole("button", { name: new RegExp(t("tags.title")) }).click();
  await page.getByTestId("tag-filter").getByLabel("VIP").check();
  await expect(page.locator("table tbody tr")).toHaveCount(1);
  await expect(page.getByRole("link", { name: "Plain Client" })).toHaveCount(0);
  await page.getByTestId("tag-filter").getByRole("button", { name: t("tags.filter_reset"), exact: true }).click();
  await expect(page.locator("table tbody tr")).toHaveCount(2);
  await page.goto(`${s.base}/clients/investors/${investor}`);
  await choose(page, ["VIP"]);
  await expect(page.locator(".tags-line .tag-chip")).toHaveText(["VIP"]);
  // The vehicles of an investor are short cards side by side (customer's remark of 09.12.2026).
  for (const model of ["Forza 350", "PCX 160"]) {
    await ok(page, "POST", `/c/${cmpPath}/vehicles`, {
      name: `Honda ${model}`,
      relation: "managed",
      owner_kind: "counterparty",
      owner_counterparty_id: investor,
      location_id: s.location,
      odometer_unit: "km",
      vehicle_type: "motorcycle",
      make_other: "Honda",
      model_other: model,
    });
  }
  await page.goto(`${s.base}/clients/investors/${investor}?tab=vehicles`);
  const tiles = page.getByTestId("investor-vehicle");
  await expect(tiles).toHaveCount(2);
  await expect(tiles.first()).toContainText("Honda");
  await expect(tiles.first()).toContainText("Пхукет");
  const [one, two] = [(await tiles.nth(0).boundingBox())!, (await tiles.nth(1).boundingBox())!];
  expect(Math.abs(one.y - two.y)).toBeLessThan(4);
  expect(Math.abs(one.height - two.height)).toBeLessThan(2);
  await page.goto(`${s.base}/clients?tab=investors`);
  await expect(page.locator("table tbody tr")).toHaveCount(2);
  await page.getByTestId("tag-filter").getByRole("button", { name: new RegExp(t("tags.title")) }).click();
  await page.getByTestId("tag-filter").getByLabel("VIP").check();
  await expect(page.locator("table tbody tr")).toHaveCount(1);
  await expect(page.getByRole("link", { name: "Tagged Capital" })).toBeVisible();
  // The category of a counterparty is not a field any more.
  await page.goto(`${s.base}/clients?tab=counterparties`);
  await expect(page.getByLabel(t("cards.field_category"))).toHaveCount(0);

  // The tags are seen in the lists of vehicles too: in the park and in the garage.
  await page.goto(`${s.base}/rentals?tab=park`);
  await expect(page.locator("table tbody tr .row-tags .tag-chip")).toHaveText(["VIP", "Проверить"]);
  // In the park of the rental the tags are a column with the same choice as in the garage
  // (customer's remark of 07.12.2026).
  await expect(page.locator("table tbody td[data-label] .row-tags")).toHaveCount(1);
  const parkRows = await page.locator("table tbody tr").count();
  const parkTags = page.getByTestId("tag-filter");
  await parkTags.getByRole("button", { name: new RegExp(t("tags.title")) }).click();
  await parkTags.getByLabel("VIP").check();
  await expect(page.locator("table tbody tr")).toHaveCount(1);
  await parkTags.getByRole("button", { name: t("tags.filter_reset"), exact: true }).click();
  await expect(page.locator("table tbody tr")).toHaveCount(parkRows);
  await page.goto(`${s.base}/vehicles`);
  await expect(page.locator("table tbody tr .row-tags .tag-chip")).toHaveText(["VIP", "Проверить"]);
  // In the garage the tags are a column of their own (customer's remark of 07.12.2026); its
  // heading offers the tags the vehicles carry, under their groups — those of no group and the
  // own ones apart — and the list shows the rows that carry the marked ones.
  await expect(page.locator("table tbody td[data-label] .row-tags")).toHaveCount(1);
  const all = await page.locator("table tbody tr").count();
  const garageTags = page.getByTestId("tag-filter");
  await garageTags.getByRole("button", { name: new RegExp(t("tags.title")) }).click();
  await expect(garageTags.getByRole("group", { name: t("tags.no_group"), exact: true }).getByRole("checkbox")).toHaveCount(1);
  await expect(garageTags.getByRole("group", { name: t("tags.personal_title"), exact: true }).getByRole("checkbox")).toHaveCount(1);
  await garageTags.getByLabel("VIP").check();
  await expect(page.locator("table tbody tr")).toHaveCount(1);
  await expect(page.locator("table tbody tr")).toContainText("Toyota Yaris");
  await garageTags.getByRole("button", { name: t("tags.filter_reset"), exact: true }).click();
  await expect(page.locator("table tbody tr")).toHaveCount(all);

  // The search inside a section finds by the tag too: in the garage — the vehicle it is put on.
  await page.goto(`${s.base}/vehicles`);
  // The garage is searched by its columns (customer's decisions of 07.12.2026): the column of
  // the name — by what its cell shows, the tags too.
  const column = t("vehicles.search_by", { column: t("vehicles.name") });
  await page.locator("thead").getByRole("button", { name: t("vehicles.name"), exact: true }).click();
  const box = page.getByRole("searchbox", { name: column, exact: true });
  await box.fill("VIP");
  const found = page.locator("table tbody tr");
  await expect(found).toHaveCount(1);
  await expect(found).toContainText("Toyota Yaris");
  await box.fill("нет такого тега");
  await expect(found).toHaveCount(0);
  await expect(page.getByText(t("rentals.none_found"), { exact: true })).toBeVisible();

  // The list of rentals and bookings is searched too — by what a row shows and by a tag.
  const booking = (
    await ok(page, "POST", `/c/${s.cmp}/bookings`, {
      vehicle_card_id: s.vehicle,
      tariff_id: s.tariff,
      client_id: s.client,
      issue_location_id: s.location,
      planned_start: bangkokIso(1, "10:00"),
      planned_end: bangkokIso(2, "10:00"),
    })
  ).rental as { id: string };
  await page.goto(`${s.base}/rentals/${booking.id}`);
  await choose(page, ["VIP"]);
  await page.goto(`${s.base}/rentals?tab=rentals`);
  const rentals = page.locator("table tbody tr");
  await expect(rentals).toHaveCount(1);
  const search = page.getByRole("searchbox", { name: t("search.section_placeholder") });
  for (const [text, count] of [["VIP", 1], ["yaris", 1], ["Петров", 1], ["нет такого", 0]] as const) {
    await search.fill(text);
    await search.press("Enter");
    await expect(rentals).toHaveCount(count);
  }

  // It is found in the single search line, and renamed everywhere at once.
  await page.goto(`${s.base}/search?q=VIP`);
  await group("tag").getByRole("link", { name: "VIP", exact: true }).click();
  await page.getByRole("button", { name: t("tags.edit"), exact: true }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel(t("tags.name")).fill("Gold");
  await dialog.getByRole("button", { name: t("common.save"), exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.locator(".tag-title")).toHaveText("Gold");
  await page.goto(`${s.base}/vehicles/${s.vehicle}`);
  await expect(page.locator(".tags-line .tag-chip")).toHaveText(["Gold", "Проверить"]);

  // Archived, it is shown on no record; restored, its marks are back.
  await page.goto(`${s.base}/company/tags`);
  // The client, the investor, the vehicle and the booking.
  await expect(rows.filter({ hasText: "Gold" })).toContainText(t("tags.count", { count: 4 }));
  // A tag is removed in the window its tile opens by the pencil (customer's decisions of
  // 06.12.2026). One put on nothing is deleted.
  await makeTag(page, t("tags.no_group"), "Лишний", "mint");
  const tile = page.getByTestId("tags-loose");
  await expect(tile.locator(".tag-rows li")).toHaveCount(2);
  await expect(tile.getByRole("button", { name: t("tags.edit"), exact: true })).toHaveCount(0);
  await tile.getByRole("button", { name: t("tags.manage_named", { group: t("tags.company_title") }), exact: true }).click();
  const managed = dialog.getByTestId("tag-manage").locator("li");
  await managed.filter({ hasText: "Лишний" }).getByRole("button", { name: t("tags.remove"), exact: true }).click();
  const ask = dialog.getByTestId("tag-remove-ask");
  await expect(ask).toContainText(t("tags.remove_ask", { name: "Лишний" }));
  await ask.getByRole("button", { name: t("tags.remove"), exact: true }).click();
  await expect(managed).toHaveCount(1);
  // One put on records is only archived — said before it is done.
  await managed.filter({ hasText: "Gold" }).getByRole("button", { name: t("tags.remove"), exact: true }).click();
  await expect(ask).toContainText(t("tags.remove_used", { name: "Gold", count: 4 }));
  await ask.getByRole("button", { name: t("tags.archive"), exact: true }).click();
  await expect(managed.filter({ hasText: "Gold" })).toContainText(t("tags.archived"));
  await page.keyboard.press("Escape");
  await expect(rows).toHaveCount(1);
  await page.goto(`${s.base}/vehicles/${s.vehicle}`);
  await expect(page.locator(".tags-line .tag-chip")).toHaveText(["Проверить"]);
  await page.goto(`${s.base}/company/tags`);
  await page.getByRole("switch", { name: t("tags.show_archived") }).check();
  await tile.getByRole("button", { name: t("tags.manage_named", { group: t("tags.company_title") }), exact: true }).click();
  await managed.filter({ hasText: "Gold" }).getByRole("button", { name: t("tags.restore"), exact: true }).click();
  await expect(managed.filter({ hasText: "Gold" })).not.toContainText(t("tags.archived"));
  await page.goto(`${s.base}/vehicles/${s.vehicle}`);
  await expect(page.locator(".tags-line .tag-chip")).toHaveText(["Gold", "Проверить"]);

  // A role is added where a card is made (customer's decision of 03.12.2026): the form of a new
  // counterparty finds the same company among the clients, and it gets the role — no second card.
  await page.goto(`${s.base}/clients/counterparties/new`);
  await page.getByRole("button", { name: t("wizard.next"), exact: true }).click();
  await page.getByRole("textbox").first().fill("Plain Client");
  await page.getByRole("button", { name: t("wizard.next"), exact: true }).click();
  await page.getByTestId("contacts-editor").locator("select").first().selectOption("phone");
  await page.getByTestId("contacts-editor").getByLabel(t("clients.contact_value_phone")).fill("+66 80 111 2222");
  const same = page.getByTestId("same-being").getByRole("listitem").filter({ hasText: "Plain Client" });
  await same.getByRole("button").click();
  await expect(page).toHaveURL(/\/clients\/counterparties\/[0-9a-f-]{36}$/);
  await expect(page.getByTestId("role-switch")).toBeVisible();
  // The pencil opens the data with the link with the profile above them.
  await page.getByRole("button", { name: t("common.edit"), exact: true }).first().click();
  await expect(page.getByRole("dialog").locator("#profile-link")).toBeVisible();
  await page.keyboard.press("Escape");

  // A role is taken away in its own list: the card goes to the archive from its row; the card
  // of the client stays.
  await page.goto(`${s.base}/clients?tab=counterparties`);
  const line = page.locator("table tbody tr").filter({ hasText: "Plain Client" });
  await line.getByTestId("row-actions").getByRole("button").click();
  await line.getByRole("menuitem", { name: t("cards.menu_archive"), exact: true }).click();
  await expect(line).toHaveCount(0);
  // The archive of the contacts is one list for every card, whoever it is (customer's decision
  // of 13.12.2026): the row says who the card is and whether it is a person or a company.
  await page.goto(`${s.base}/clients?tab=archive`);
  const kept = page.getByTestId("contacts-archive").locator("tbody tr").filter({ hasText: "Plain Client" });
  await expect(kept).toHaveCount(1);
  await expect(kept).toContainText(t("cards.role_counterparty"));
  await expect(kept).toContainText(t("clients.kind_company"));
  await page.goto(`${s.base}/clients`);
  await expect(page.getByRole("link", { name: "Plain Client" })).toBeVisible();
});
