import { expect, test } from "@playwright/test";

import { createCompany, ok, registerUser, uniqueEmail, waitForServer } from "../lib/api";
import { t } from "../lib/i18n";

// Customer's decision of 22.11.2026 (§ 11.1.9): the storage places are a list of each warehouse,
// kept in its settings as the posts of a service are. The stock shows the places and is searched
// by them; a place is chosen from the list, and a unit lies in one place.
test("storage places are a list of the warehouse", async ({ page }) => {
  await waitForServer(page);
  await registerUser(page, uniqueEmail("places"), "Анна", "Петрова");
  const s = await createCompany(page);
  await ok(page, "POST", `/c/${s.cmp}/modules/warehouse/connect`, { locations: [s.location] });
  const locations = (await ok(page, "GET", `/c/${s.cmp}/locations`)).locations as {
    contexts: { id: string; type: string }[];
  }[];
  const context = locations.flatMap((l) => l.contexts).find((c) => c.type === "warehouse")!.id;
  const item = (await ok(page, "POST", `/c/${s.cmp}/warehouse/items`, { name: "Колодки", unit: "piece" })).item as {
    id: string;
  };
  // The places are a list of the warehouse (customer's decision of 22.11.2026): one is made
  // here, another in the settings of the warehouse below.
  await ok(page, "POST", `/c/${s.cmp}/warehouse/places`, { context_id: context, name: "Стеллаж 1" });
  const receipt = (
    await ok(page, "POST", `/c/${s.cmp}/warehouse/receipts`, {
      source: "purchase",
      context_id: context,
      lines: [{ item_id: item.id, quantity: 1, unit_cost: "100", tags: ["Стеллаж 1"] }],
    })
  ).receipt as { id: string; version: number };
  await ok(page, "POST", `/c/${s.cmp}/warehouse/receipts/${receipt.id}/post`, { expected_version: receipt.version });

  // The settings of the warehouse keep the list of its places: a place is added by Enter, and
  // renamed with the pencil.
  await page.goto(`${s.base}/warehouse?tab=storages`);
  const placesList = page.locator(".places-of", { hasText: "Пхукет" });
  await expect(placesList.locator(".place-list li")).toHaveText([/Стеллаж 1/]);
  await placesList.getByRole("textbox", { name: t("places.new"), exact: true }).fill("Стеллаж 2");
  await placesList.getByRole("textbox", { name: t("places.new"), exact: true }).press("Enter");
  await expect(placesList.locator(".place-list li")).toHaveText([/Стеллаж 1/, /Стеллаж 2/]);
  await placesList.getByRole("button", { name: `${t("common.edit")}: Стеллаж 2`, exact: true }).click();
  await expect(placesList.getByRole("button", { name: t("warehouse.to_archive"), exact: true })).toBeVisible();
  await placesList.getByRole("button", { name: t("common.cancel"), exact: true }).click();
  // The tags have no group of the places any more.
  await page.goto(`${s.base}/company/tags`);
  await expect(page.locator("section.tag-group")).toHaveCount(0);

  // The stock shows the place and is searched by it.
  await page.goto(`${s.base}/warehouse`);
  const rows = page.locator("table tbody tr");
  await expect(rows).toHaveCount(1);
  // The filters of the stock stand in the line under the tabs, in its middle, not in the table
  // (customer's remark of 23.12.2026).
  const stockLine = page.getByTestId("sub-bar");
  const allItems = stockLine.getByRole("button", { name: t("stock.item"), exact: true });
  await expect(allItems).toContainText(t("stock.all_items"));
  await expect(page.locator(".card").getByRole("button", { name: t("stock.item"), exact: true })).toHaveCount(0);
  const [stockLineAt, allItemsAt] = [(await stockLine.boundingBox())!, (await allItems.boundingBox())!];
  expect(Math.abs(stockLineAt.height - 57)).toBeLessThan(1);
  expect(Math.abs(allItemsAt.y + allItemsAt.height / 2 - (stockLineAt.y + 28))).toBeLessThan(2);
  // The list with marks has the look of every choice of the line (customer's remark of
  // 23.12.2026): a white field with the line and the arrow; as wide as its words and not bold,
  // and it begins where the words of the tabs begin (customer's decisions of 30.12.2026).
  const lookOf = (control: typeof allItems) =>
    control.evaluate((el) => {
      const c = getComputedStyle(el);
      return [c.backgroundColor, c.color, c.borderTopColor, c.borderTopWidth, c.borderRadius, c.fontWeight, c.fontSize, c.paddingLeft, c.paddingRight, c.backgroundImage, c.backgroundPosition, c.height].join(" | ");
    });
  await page.mouse.move(640, 600);
  const itemsLook = await lookOf(allItems);
  // The buttons that begin a record carry no plus (customer's remark of 23.12.2026).
  await expect(stockLine.locator(".section-actions a.button")).not.toHaveCount(0);
  await expect(stockLine.locator(".section-actions :is(button, a.button) svg")).toHaveCount(0);
  await expect(allItems).not.toContainText("▾");
  expect(allItemsAt.width).toBeLessThan(stockLineAt.width / 5);
  expect(itemsLook).toContain(" | 400 | ");
  expect(Math.abs(allItemsAt.x - (stockLineAt.x + 16))).toBeLessThan(2);
  // The place tags are among the columns the arrow of the heading opens (customer's decision
  // of 20.11.2026).
  await page.getByRole("button", { name: t("stock.more_columns"), exact: true }).click();
  await expect(rows).toContainText("Стеллаж 1");
  // The search is the one of the section, in the line of its tabs (customer's decision of
  // 13.12.2026); the header has no search of the whole company there.
  const sectionSearch = page.locator(".tabs-bar").first().getByRole("searchbox", { name: t("search.section_placeholder"), exact: true });
  await expect(page.locator(".topbar-search")).toHaveCount(0);
  // On a window too narrow for the tabs and the search in one line, the search stays at the
  // right end of the first line and the tabs go to a second one (customer's remark of
  // 29.12.2026).
  {
  await page.setViewportSize({ width: 960, height: 720 });
  const tabsLine = page.locator(".tabs-bar").first();
  const tabsOf = tabsLine.getByRole("tab");
  const [firstTab, lastTab, searchAt, wholeLineAt] = [
    (await tabsOf.first().boundingBox())!,
    (await tabsOf.last().boundingBox())!,
    (await sectionSearch.boundingBox())!,
    (await tabsLine.boundingBox())!,
  ];
  expect(lastTab.y).toBeGreaterThan(firstTab.y + firstTab.height - 2);
  expect(searchAt.y).toBeLessThan(firstTab.y + firstTab.height);
  expect(searchAt.y + searchAt.height).toBeGreaterThan(firstTab.y);
  expect(Math.abs(searchAt.x + searchAt.width - (wholeLineAt.x + wholeLineAt.width))).toBeLessThan(3);
    // The button of the order of the tabs stays in the first line, by the search.
    const orderAt = (await tabsLine.locator("button.tabs-order").boundingBox())!;
    expect(orderAt.y + orderAt.height).toBeLessThanOrEqual(firstTab.y + firstTab.height + 1);
    expect(orderAt.x + orderAt.width).toBeLessThanOrEqual(searchAt.x);
  }
  await page.setViewportSize({ width: 1280, height: 720 });
  await sectionSearch.fill("стеллаж 1");
  await sectionSearch.press("Enter");
  await expect(rows).toHaveCount(1);
  await sectionSearch.fill("стеллаж 9");
  await sectionSearch.press("Enter");
  await expect(page.getByText(t("stock.empty"))).toBeVisible();

  // The nomenclature: the archive is switched in the line under the tabs, not in the table
  // (customer's remark of 23.12.2026); the line is the one of every section — of one height,
  // with the buttons of the tab at its right end.
  await page.goto(`${s.base}/warehouse?tab=items`);
  const line = page.getByTestId("sub-bar");
  const archive = line.getByRole("switch", { name: t("warehouse.show_archived"), exact: true });
  await expect(archive).toBeVisible();
  await expect(page.locator(".card").getByText(t("warehouse.show_archived"))).toHaveCount(0);
  await expect(page.locator(".card").getByRole("checkbox")).toHaveCount(0);
  const [tabsAt, lineAt] = [(await page.locator(".tabs-bar").first().boundingBox())!, (await line.boundingBox())!];
  expect(Math.abs(lineAt.y - (tabsAt.y + tabsAt.height))).toBeLessThan(1);
  expect(Math.abs(lineAt.height - 57)).toBeLessThan(1);
  expect(Math.abs(lineAt.width - tabsAt.width)).toBeLessThan(1);
  const lineMiddle = lineAt.y + 28;
  const switchAt = (await archive.locator("xpath=ancestor::label").boundingBox())!;
  expect(Math.abs(switchAt.y + switchAt.height / 2 - lineMiddle)).toBeLessThan(2);
  for (const button of await line.locator(".section-actions .button").all()) {
    const at = (await button.boundingBox())!;
    expect(Math.abs(at.y + at.height / 2 - lineMiddle)).toBeLessThan(2);
  }
  await expect(page.locator("table tbody tr")).toHaveCount(1);
  await archive.check();
  await expect(page.getByText(t("warehouse.no_items"))).toBeVisible();
  await archive.uncheck();
  await expect(page.locator("table tbody tr")).toHaveCount(1);

  // The operations, the reserves and the inventories (customer's remarks of 23.12.2026): the
  // filter of a list stands in the line under the tabs, a quarter of it wide, and the button
  // that begins a record at its right end; the tables hold nothing but their lines.
  const inLine = async (control: ReturnType<typeof line.getByRole>) => {
    await expect(control).toBeVisible();
    const [at, bar] = [(await control.boundingBox())!, (await line.boundingBox())!];
    expect(Math.abs(bar.height - 57)).toBeLessThan(1);
    expect(Math.abs(at.y + at.height / 2 - (bar.y + 28))).toBeLessThan(2);
    return { at, bar };
  };
  await page.goto(`${s.base}/warehouse?tab=operations`);
  const shown = await inLine(line.getByRole("combobox", { name: t("operations.filter"), exact: true }));
  expect(Math.abs(shown.at.x - (shown.bar.x + 16))).toBeLessThan(2);
  // As wide as its words, not a quarter of the line (customer's decision of 30.12.2026).
  expect(shown.at.width).toBeLessThan(shown.bar.width / 4 - 20);
  expect(await line.getByRole("combobox", { name: t("operations.filter"), exact: true }).evaluate((el) => getComputedStyle(el).fontWeight)).toBe("400");
  await expect(page.locator(".card").getByRole("combobox")).toHaveCount(0);
  // The pointer stands away: under it the frame of a field is of the accent.
  await page.mouse.move(640, 600);
  expect(await lookOf(line.getByRole("combobox", { name: t("operations.filter"), exact: true }))).toBe(itemsLook);
  // The button of a choice holds the chosen value alone (customer's decision of 23.12.2026): the
  // name of the choice is written neither before the value nor anywhere in the line.
  const show = line.getByRole("combobox", { name: t("operations.filter"), exact: true });
  const wordsOf = async () => (await line.locator(".sub-bar-main").innerText()).trim();
  await show.selectOption("in_transit");
  await expect(show.locator("option:checked")).toHaveText(t("operations.state_in_transit"));
  await expect(line.locator(".pick-caption")).toHaveCount(0);
  expect(await wordsOf()).not.toContain(t("operations.filter"));
  const showAt = (await show.boundingBox())!;
  expect(Math.abs(showAt.x - shown.at.x)).toBeLessThan(1);
  expect(Math.abs(showAt.width - shown.at.width)).toBeLessThan(1);
  expect(await show.evaluate((el) => parseFloat(getComputedStyle(el).paddingLeft))).toBeLessThan(14);
  await show.selectOption("");
  await page.goto(`${s.base}/warehouse?tab=reserves`);
  await expect(line.locator(".pick-caption")).toHaveCount(0);
  const stateAt = await inLine(line.getByRole("combobox", { name: t("reserves.state"), exact: true }));
  await expect(line.getByRole("combobox", { name: t("reserves.state"), exact: true }).locator("option:checked")).toHaveText(t("reserves.state_active"));
  expect(await wordsOf()).not.toContain(t("reserves.state"));
  expect(Math.abs(stateAt.at.x - (stateAt.bar.x + 16))).toBeLessThan(2);
  const newReserve = line.getByRole("button", { name: t("reserves.new"), exact: true });
  const reserveAt = await inLine(newReserve);
  expect(Math.abs(reserveAt.at.x + reserveAt.at.width - (reserveAt.bar.x + reserveAt.bar.width))).toBeLessThan(2);
  await expect(page.locator(".card").getByRole("combobox")).toHaveCount(0);
  await expect(page.locator(".page > .actions, .page .actions button.primary")).toHaveCount(0);
  await newReserve.click();
  await expect(page.getByRole("heading", { name: t("reserves.new"), exact: true })).toBeVisible();
  await expect(newReserve).toHaveAttribute("aria-pressed", "true");
  // A date with its time (customer's decision of 23.12.2026): not the field of the browser but
  // ours — the day and the time are typed in the two parts of one field, or chosen in our
  // calendar, which has the hours and the minutes under the days.
  await expect(page.locator('input[type="datetime-local"]')).toHaveCount(0);
  const term = page.locator(".date-field.with-time").filter({ has: page.getByLabel(t("reserves.expires_at")) });
  await expect(term).toHaveAttribute("data-value", "");
  await term.locator("input").first().fill("05.03.2027");
  // A day without a time is not a moment yet.
  await expect(term).toHaveAttribute("data-value", "");
  await term.locator("input.time-part").fill("9:30");
  await expect(term).toHaveAttribute("data-value", "2027-03-05T09:30");
  await expect(term.locator("input.time-part")).toHaveValue("09:30");
  await term.getByRole("button", { name: t("moment.choose"), exact: true }).click();
  const momentWindow = term.getByRole("dialog", { name: t("moment.choose") });
  await expect(momentWindow.getByRole("combobox", { name: t("moment.hours"), exact: true })).toHaveValue("09");
  await expect(momentWindow.getByRole("combobox", { name: t("moment.minutes"), exact: true })).toHaveValue("30");
  await momentWindow.getByRole("combobox", { name: t("moment.hours"), exact: true }).selectOption("18");
  await momentWindow.getByRole("combobox", { name: t("moment.minutes"), exact: true }).selectOption("45");
  const twelfth = new Intl.DateTimeFormat("ru", { dateStyle: "long", timeZone: "UTC" }).format(Date.UTC(2027, 2, 12));
  await momentWindow.getByRole("button", { name: twelfth, exact: true }).click();
  await momentWindow.getByRole("button", { name: t("calendar.ok"), exact: true }).click();
  await expect(momentWindow).toHaveCount(0);
  await expect(term).toHaveAttribute("data-value", "2027-03-12T18:45");
  await expect(term.locator("input").first()).toHaveValue("12.03.2027");
  // «Reset» takes the moment away.
  await term.getByRole("button", { name: t("moment.choose"), exact: true }).click();
  await momentWindow.getByRole("button", { name: t("calendar.reset"), exact: true }).click();
  await expect(term).toHaveAttribute("data-value", "");
  await expect(term.locator("input.time-part")).toHaveValue("");
  await newReserve.click();
  await expect(page.getByRole("heading", { name: t("reserves.new"), exact: true })).toHaveCount(0);
  await page.goto(`${s.base}/warehouse?tab=inventory`);
  const newCount = line.getByRole("button", { name: t("inventory.new_title"), exact: true });
  const countAt = await inLine(newCount);
  expect(Math.abs(countAt.at.x + countAt.at.width - (countAt.bar.x + countAt.bar.width))).toBeLessThan(2);
  await expect(page.locator(".card").getByRole("combobox")).toHaveCount(0);
  await expect(page.getByRole("heading", { name: t("inventory.new_title"), exact: true })).toHaveCount(0);
  await newCount.click();
  const countWindow = page.getByRole("dialog", { name: t("inventory.new_title") });
  await expect(countWindow.getByRole("combobox", { name: t("receipts.warehouse"), exact: true })).toBeVisible();
  await expect(countWindow.getByRole("button", { name: t("inventory.start"), exact: true })).toBeEnabled();
  await page.keyboard.press("Escape");
  await expect(countWindow).toHaveCount(0);

  // The places of a unit are chosen, not written: a new one is typed by whoever may make it.
  await page.goto(`${s.base}/warehouse/items/${item.id}`);
  // The form of the item: no note of the category, and applicability asks for the type of the
  // vehicle before the make.
  await expect(page.getByText(t("warehouse.category"), { exact: true })).toHaveCount(0);
  // The explanation of the category is under «i», and an empty comment takes one line as high
  // as the field beside it (customer's remarks of 21.11.2026).
  await expect(page.getByText(t("categories.hint"))).toBeHidden();
  const comment = page.locator("textarea.growing");
  const low = (await comment.boundingBox())!.height;
  expect(low).toBeLessThan(50);
  await comment.fill("one\ntwo\nthree\nfour");
  expect((await comment.boundingBox())!.height).toBeGreaterThan(low + 40);
  await comment.fill("");
  expect((await comment.boundingBox())!.height).toBe(low);
  // The photo (customer's decisions of 21.11.2026): a file only, no link; without a photo there
  // is one button. It stands under the line of the barcodes and the comment.
  const card = page.locator("form").filter({ has: page.locator(".item-columns") });
  const pencil = card.locator(".item-photo").getByRole("button", { name: t("common.edit"), exact: true });
  const choose = card.getByRole("button", { name: t("images.choose"), exact: true });
  await expect(choose).toBeVisible();
  await expect(pencil).toHaveCount(0);
  await expect(card.locator(".item-photo").getByRole("textbox")).toHaveCount(0);
  const code = card.getByRole("textbox", { name: t("warehouse.barcode"), exact: true });
  expect(Math.abs((await code.boundingBox())!.y - (await comment.boundingBox())!.y)).toBeLessThan(40);
  expect((await choose.boundingBox())!.y).toBeGreaterThan((await code.boundingBox())!.y);
  await comment.fill("Проверить");
  await Promise.all([
    page.waitForResponse((r) => r.request().method() === "PATCH" && r.url().includes(`/warehouse/items/${item.id}`)),
    card.getByRole("button", { name: t("common.save"), exact: true }).click(),
  ]);
  // What was saved is seen (customer's remark of 21.11.2026): «Saved» beside the button, and the
  // button waits for the next change. The way back names the catalog, not the whole section.
  const saving = card.getByRole("button", { name: t("common.save"), exact: true });
  await expect(card.getByRole("status")).toContainText(t("common.saved"));
  await expect(saving).toBeDisabled();
  await expect(page.getByRole("link", { name: `← ${t("warehouse.tab_items")}` })).toBeVisible();
  await comment.fill("Проверить ещё");
  await expect(saving).toBeEnabled();
  await expect(card.getByRole("status")).toHaveCount(0);
  // The blocks under the card (customer's remarks of 21.11.2026). The stock and the minimum are
  // one block: a line per warehouse.
  const place = (name: string) => page.locator(".place-line", { hasText: name });
  await expect(place("Пхукет")).toContainText("1");
  await expect(place("Пхукет").getByRole("textbox", { name: t("prices.minimum_title") })).toBeVisible();
  await expect(page.getByRole("heading", { name: t("prices.minimum_title") })).toHaveCount(0);
  // The barcodes are in the card itself: Enter puts one into the card and does not save it; it
  // is written by «Save», as the rest of the card (customer's remark of 22.11.2026).
  await card.getByRole("textbox", { name: t("warehouse.barcode"), exact: true }).fill("4601234567890");
  await card.getByRole("textbox", { name: t("warehouse.barcode"), exact: true }).press("Enter");
  await expect(page.locator(".code-chip")).toContainText("4601234567890");
  await expect(saving).toBeEnabled();
  await page.reload();
  await expect(page.locator(".code-chip")).toHaveCount(0);
  await card.getByRole("textbox", { name: t("warehouse.barcode"), exact: true }).fill("4601234567890");
  await card.getByRole("button", { name: t("warehouse.add_barcode"), exact: true }).click();
  await Promise.all([
    page.waitForResponse((r) => r.request().method() === "PATCH" && r.url().includes(`/warehouse/items/${item.id}`)),
    saving.click(),
  ]);
  await expect(card.getByRole("status")).toContainText(t("common.saved"));
  await page.reload();
  await expect(page.locator(".code-chip")).toContainText("4601234567890");
  // The cross takes the barcode out only after «Save» too.
  await page.locator(".code-chip").getByRole("button", { name: t("rights.remove"), exact: true }).click();
  await expect(page.locator(".code-chip")).toHaveCount(0);
  await page.reload();
  await expect(page.locator(".code-chip")).toContainText("4601234567890");
  // One button of deletion: a used item is offered the archive instead.
  const state = page.locator(".item-state");
  await state.getByRole("button", { name: t("locations.delete"), exact: true }).click();
  await state.getByRole("button", { name: t("locations.delete_confirm"), exact: true }).click();
  await expect(state.getByRole("alert")).toContainText(t("warehouse.delete_used"));
  await expect(state.getByRole("button", { name: t("warehouse.to_archive"), exact: true })).toBeVisible();
  await state.getByRole("button", { name: t("common.cancel"), exact: true }).click();
  const adding = page
    .locator("section.card")
    .filter({ hasText: t("warehouse.section_parts") })
    .getByRole("button", { name: t("warehouse.add_applicability"), exact: true });
  await adding.click();
  const make = page.getByRole("combobox", { name: t("vehicles.make"), exact: true });
  await expect(make).toBeDisabled();
  await page.getByRole("combobox", { name: t("warehouse.vehicle_type") }).selectOption("passenger_car");
  await expect(make).toBeEnabled();
  // OK adds the row as text, the cross drops the one being added.
  await make.selectOption("TOYOTA");
  await page.getByRole("button", { name: t("calendar.ok"), exact: true }).click();
  await expect(page.locator(".applies-row")).toHaveText(/Toyota/);
  await adding.click();
  await page.getByRole("button", { name: t("common.cancel"), exact: true }).click();
  await expect(make).toHaveCount(0);
  await expect(page.locator(".applies-row")).toHaveCount(1);
  // A country the list does not have is typed by hand.
  await page.locator('select:has(option[value="TH"])').selectOption("__other");
  await page.getByLabel(t("warehouse.country_other"), { exact: true }).fill("Абхазия");
  const patched = page.waitForResponse((r) => r.request().method() === "PATCH" && r.url().includes("/warehouse/items/"));
  await page.getByRole("button", { name: t("common.save"), exact: true }).click();
  expect((await patched).status()).toBe(200);
  await page.reload();
  await expect(page.getByLabel(t("warehouse.country_other"), { exact: true })).toHaveValue("Абхазия");
  await expect(page.locator(".applies-row")).toHaveText(/Toyota/);
  // A make and a model named in the name are offered; pressing the offer adds them.
  await page.locator("label.field").filter({ hasText: new RegExp(`^${t("warehouse.name")}$`) }).locator("input").fill("Колодки передние ford focus");
  // The position named in the name presses its button.
  await expect(page.getByRole("button", { name: new RegExp(t("warehouse.value_front")) })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("button", { name: new RegExp(t("warehouse.value_rear")) })).toHaveAttribute("aria-pressed", "false");
  const offer = page.getByRole("button", { name: "Ford Focus", exact: true });
  await offer.click();
  await expect(page.locator(".applies-row")).toHaveCount(2);
  await expect(offer).toHaveCount(0);
  // The units, their place marks and the sale price are not in the card of the catalog. A
  // double press on the row of the stock opens the card of the item in the stock: the lists are
  // in windows of their own, the catalog is a link (customer's decisions of 21.11.2026).
  await expect(page.getByRole("button", { name: t("stock.edit_tags"), exact: true })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: t("prices.title") })).toHaveCount(0);
  await page.goto(`${s.base}/warehouse?tab=stock`);
  await page.locator("tr.opens").first().dblclick();
  await expect(page).toHaveURL(/\/warehouse\/stock\//);
  await expect(page.locator(".scroll-window")).toContainText("AST-");
  // A piece item has no block of prices: the price is in the line of each unit. What the goods
  // are is read above the list.
  await expect(page.getByRole("heading", { name: t("prices.title") })).toHaveCount(0);
  await expect(page.locator(".goods-facts")).toContainText("Абхазия");
  // Everything about the goods is read here: the compatibility and the barcodes too.
  await expect(page.locator(".goods-facts")).toContainText("Toyota");
  await expect(page.locator(".goods-facts")).toContainText("4601234567890");
  await expect(page.locator(".scroll-window tbody td").nth(1)).toHaveText("1");
  await expect(page.getByRole("link", { name: t("stock.to_card"), exact: true })).toBeVisible();
  // The page of an item (customer's decision of 08.12.2026): the way back and the card in one
  // line, level; the name and what the item is — one block; the warehouses under it are plain
  // lists, not blocks.
  const ends = [
    (await page.getByRole("link", { name: `← ${t("warehouse.tab_stock")}`, exact: true }).boundingBox())!,
    (await page.getByRole("link", { name: t("stock.to_card"), exact: true }).boundingBox())!,
  ];
  expect(Math.abs(ends[0].y + ends[0].height / 2 - (ends[1].y + ends[1].height / 2))).toBeLessThan(3);
  await expect(page.locator("section.card.unit-card .goods-facts")).toHaveCount(1);
  await expect(page.locator("section.card .scroll-window")).toHaveCount(0);
  await expect(page.locator(".stock-place .scroll-window")).not.toHaveCount(0);
  await expect(page.getByRole("link", { name: `← ${t("warehouse.tab_stock")}` })).toBeVisible();
  // No unit has a serial number, so there is no such column; the sale price is in the line of
  // the unit, and the storage place is named so (customer's remarks of 21.11.2026).
  const unitsHead = page.locator(".scroll-window thead");
  await expect(unitsHead).not.toContainText(t("receipts.serial_number"));
  await expect(unitsHead).toContainText(t("stock.sale_price"));
  await expect(unitsHead).toContainText(t("stock.tags"));
  // Several units are marked and get one price at once (customer's decision of 21.11.2026).
  await page.getByRole("checkbox", { name: t("stock.mark_all"), exact: true }).check();
  const bar = page.locator(".units-bar");
  // What is done with the marked units stands at the right of the name of the warehouse, in
  // its line; the list under it does not move down (customer's remark of 08.12.2026).
  const placeName = (await page.locator(".stock-place h2").first().boundingBox())!;
  const barAt = (await bar.boundingBox())!;
  expect(barAt.x).toBeGreaterThan(placeName.x + placeName.width);
  expect(barAt.y).toBeLessThan(placeName.y + placeName.height);
  await expect(bar).toContainText(t("stock.marked", { count: 1 }));
  await expect(bar.getByRole("button", { name: t("stock.tags"), exact: true })).toBeVisible();
  await bar.getByRole("button", { name: t("stock.sale_price"), exact: true }).click();
  await bar.getByRole("textbox", { name: t("stock.sale_price"), exact: true }).fill("250");
  await bar.getByRole("button", { name: t("common.save"), exact: true }).click();
  await expect(bar).toHaveCount(0);
  // The price in the line is read, not typed: it is changed for the marked units by the button
  // (customer's decision of 08.12.2026).
  await expect(page.locator(".scroll-window tbody .price-shown")).toHaveText("250.00 THB");
  await expect(page.locator(".scroll-window tbody input:not([type=checkbox])")).toHaveCount(0);
  await page.getByRole("button", { name: t("stock.edit_tags"), exact: true }).first().click();
  // The place is chosen from the list of the warehouse, not typed; a unit has one place.
  const cell = page.locator("td", { has: page.locator(".place-select") }).last();
  await cell.getByRole("combobox", { name: t("stock.tags"), exact: true }).selectOption("Стеллаж 2");
  // The headings of the prices stand over their values (customer's remark of 22.11.2026).
  const middle = async (locator: ReturnType<typeof page.locator>) => {
    const box = (await locator.boundingBox())!;
    return box.x + box.width / 2;
  };
  const priceHead = page.locator(".units-table th.price-col");
  expect(Math.abs((await middle(priceHead)) - (await middle(page.locator(".units-table td.price-col .price-shown"))))).toBeLessThan(12);
  // The button beside the list is small: the line does not grow and nothing moves aside.
  // The columns keep their places while a place is being chosen (customer's remark of
  // 22.11.2026): the price stands where it stood.
  const priceAt = async () => (await page.locator(".scroll-window tbody .price-shown").boundingBox())!.x;
  const editing = await priceAt();
  const saveIt = cell.getByRole("button", { name: t("common.save"), exact: true });
  expect((await saveIt.boundingBox())!.width).toBeLessThan(40);
  await saveIt.click();
  await expect(page.locator(".scroll-window tbody")).toContainText("Стеллаж 2");
  expect(Math.abs((await priceAt()) - editing)).toBeLessThan(2);
  await expect(page.locator(".scroll-window tbody")).not.toContainText("Стеллаж 1");
  // The marked units go into an operation of the warehouse (customer's remark of 22.11.2026):
  // it opens with the warehouse, the item and the units already chosen.
  const stockCard = page.url();
  await page.getByRole("checkbox", { name: t("stock.mark_all"), exact: true }).check();
  for (const kind of ["move", "write_off"]) {
    await expect(page.locator(".units-bar").getByRole("button", { name: t(`operations.new_${kind}`), exact: true })).toBeVisible();
  }
  // Goods are not issued «to a vehicle» from here: they leave into an order or into a service
  // (customer's decision of 22.11.2026). This location has no service, so only the order is
  // offered. The order is found by the phone; it shows the phone and the date.
  for (const kind of ["issue", "consume"]) {
    await expect(page.locator(".units-bar").getByRole("button", { name: t(`operations.new_${kind}`), exact: true })).toHaveCount(0);
  }
  await expect(page.locator(".units-bar").getByRole("button", { name: t("send.to_service"), exact: true })).toHaveCount(0);
  const buyer = ((await ok(page, "POST", `/c/${s.cmp}/clients`, {
    kind: "person",
    first_name: "Иван",
    last_name: "Покупатель",
    contacts: [{ kind: "phone", value: "+66812223344" }],
  })).client as { id: string }).id;
  const bought = ((await ok(page, "POST", `/c/${s.cmp}/warehouse/sales/start`, { client_id: buyer })).order as { id: string }).id;
  await page.locator(".units-bar").getByRole("button", { name: t("send.to_order"), exact: true }).click();
  // «New order» is a button of its own, there at once: a client of the base or a new one
  // (customer's remark of 22.11.2026). The search looks only among the open orders.
  const newOrder = page.getByRole("dialog", { name: t("send.new_order") });
  await page.getByRole("dialog").getByRole("button", { name: t("send.new_order"), exact: true }).click();
  await newOrder.getByRole("combobox").click();
  await expect(newOrder.getByText(t("rentals.new_client"), { exact: false })).toBeVisible();
  await newOrder.getByRole("button", { name: `← ${t("send.open_orders")}` }).click();
  const toOrder = page.getByRole("dialog", { name: t("send.to_order") });
  await toOrder.getByRole("textbox", { name: t("send.order_search") }).fill("2223344");
  await expect(toOrder.locator(".pick-list li").first()).toContainText("+66812223344");
  await toOrder.locator(".pick-list").first().getByRole("button").first().click();
  await expect(page).toHaveURL(new RegExp(`/orders/${bought}$`));
  await expect(page.locator("main")).toContainText("Колодки");
  // Sold goods are taken back with a valuation (customer's decisions of 22.11.2026): the order
  // is closed, its closing is cancelled, and «Return» takes the valuation — what the client gets
  // back and the cost at which the unit comes into the stock again. The sale stays posted.
  const version = async () => ((await ok(page, "GET", `/c/${s.cmp}/orders/${bought}`)).order as { version: number }).version;
  await ok(page, "POST", `/c/${s.cmp}/orders/${bought}/close`, { expected_version: await version() });
  await ok(page, "POST", `/c/${s.cmp}/orders/${bought}/reopen`, { expected_version: await version(), reason: "возврат" });
  await page.reload();
  const goods = page.getByTestId("order-contents").locator("section.card", { has: page.getByRole("heading", { name: t("sales.goods"), exact: true }) });
  await goods.getByRole("button", { name: t("returns.give_back"), exact: true }).click();
  await goods.locator(".line-card input").first().fill("60");
  await goods.locator(".line-card").getByRole("button", { name: t("returns.give_back"), exact: true }).click();
  await expect(goods).toContainText(t("sales.state_returned"));
  await expect(goods).toContainText("60.00");
  // An order without a rental has no delivery to add (customer's decision of 09.12.2026); the
  // closing stands at the right edge of the head, after the cancel and the payment.
  const contents = page.getByTestId("order-contents");
  await expect(contents.getByRole("button", { name: `+ ${t("orders.add_goods")}`, exact: true })).toBeVisible();
  await expect(contents.getByRole("button", { name: `+ ${t("orders.add_delivery")}`, exact: true })).toHaveCount(0);
  await expect(page.locator(".order-head .actions button")).toHaveText([t("orders.cancel_button"), t("payments.pay"), t("orders.close")]);
  await expect(page.locator(".order-head .tags-line")).toBeVisible();
  // The term of payment is set in a window; its pencil stays in the line of the value, also
  // beside the mark of an overdue payment (customer's remarks of 09.12.2026).
  const aside = page.locator(".order-aside");
  await aside.getByRole("button", { name: t("orders.payment_due_set"), exact: true }).click();
  const due = page.getByRole("dialog", { name: t("orders.payment_due") });
  await due.locator(".date-field input").fill("2020-01-01");
  await due.getByRole("button", { name: t("common.save"), exact: true }).click();
  await expect(aside).toContainText(t("orders.overdue"));
  const [valueAt, pencilAt] = [
    (await aside.getByText("2020-01-01", { exact: true }).boundingBox())!,
    (await aside.getByRole("button", { name: t("orders.payment_due_set"), exact: true }).boundingBox())!,
  ];
  expect(Math.abs(valueAt.y + valueAt.height / 2 - (pencilAt.y + pencilAt.height / 2))).toBeLessThan(8);
  expect(pencilAt.x).toBeLessThan(valueAt.x + valueAt.width + 12);
  await aside.getByRole("button", { name: t("orders.change_responsible"), exact: true }).click();
  await expect(page.getByRole("dialog", { name: t("orders.responsible") })).toBeVisible();
  await page.getByRole("dialog").getByRole("button", { name: t("common.cancel"), exact: true }).click();
  await page.goto(stockCard);
  await page.getByRole("checkbox", { name: t("stock.mark_all"), exact: true }).check();
  // Goods used on a vehicle of the company go into an internal order (customer's decisions of
  // 22.11.2026): «New order» → «For own vehicle»; on an own vehicle — at the purchase cost.
  await ok(page, "POST", `/c/${s.cmp}/vehicles`, { name: "Honda Click", location_id: s.location, odometer_unit: "km" });
  await page.locator(".units-bar").getByRole("button", { name: t("send.to_order"), exact: true }).click();
  await page.getByRole("dialog").getByRole("button", { name: t("send.new_order"), exact: true }).click();
  await newOrder.getByRole("button", { name: t("send.own_vehicle"), exact: true }).click();
  await newOrder.getByRole("combobox", { name: t("operations.vehicle") }).selectOption({ index: 1 });
  await newOrder.getByRole("button", { name: t("sales.add_button"), exact: true }).click();
  await expect(page).toHaveURL(/\/orders\/[0-9a-f-]+$/);
  await expect(page.locator("main")).toContainText(t("send.used_on", { vehicle: "Honda Click" }));
  await expect(page.locator("main")).toContainText(t("send.at_cost"));
  const internal = page.url().split("/").pop()!;
  const used = ((await ok(page, "GET", `/c/${s.cmp}/warehouse/orders/${internal}/sale-lines`)).lines as { id: string; amount: string }[])[0];
  // The purchase cost of the unit is now the valuation of its return.
  expect(used.amount).toBe("60.00");
  await ok(page, "DELETE", `/c/${s.cmp}/warehouse/orders/${internal}/sale-lines/${used.id}`);
  await page.goto(stockCard);
  await page.getByRole("checkbox", { name: t("stock.mark_all"), exact: true }).check();
  await page.locator(".units-bar").getByRole("button", { name: t("operations.new_write_off"), exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name: t("operations.new_write_off") })).toBeVisible();
  await expect(page.locator(".line-card input[type=checkbox]")).toBeChecked();
  await page.goto(stockCard);

  // The section is laid out as the others are (customer's remarks of 20.11.2026): no heading
  // on the screen, the tabs at the left, the buttons of the open tab in a column at the right.
  await page.goto(`${s.base}/warehouse?tab=stock`);
  // The settings search themselves too: the names of the settings of every tab (customer's
  // decision of 13.12.2026).
  await page.goto(`${s.base}/settings`);
  const settingsSearch = page.locator(".tabs-bar").first().getByRole("searchbox", { name: t("search.section_placeholder"), exact: true });
  await expect(page.locator(".topbar-search")).toHaveCount(0);
  await settingsSearch.fill(t("settings.export"));
  await settingsSearch.press("Enter");
  await expect(page.locator(".list-link")).toHaveCount(1);
  await expect(page.locator(".list-link")).toContainText(t("settings.export"));
  await page.goto(`${s.base}/warehouse?tab=stock`);
  const tabsLine = (await page.locator(".tabs-bar").first().boundingBox())!;
  const fieldAt = (await page.locator(".tabs-bar").first().getByRole("searchbox").boundingBox())!;
  expect(fieldAt.y + fieldAt.height).toBeLessThanOrEqual(tabsLine.y + tabsLine.height + 1);
  expect(tabsLine.height).toBeLessThan(60);
  const side = page.locator(".section-actions");
  await expect(side.getByRole("link", { name: t("receipts.create") })).toBeVisible();
  await expect(side.getByRole("link", { name: t("sales.sell") })).toBeVisible();
  await expect(page.locator("main").getByRole("link", { name: t("receipts.create") })).toHaveCount(1);
  const heading = page.getByRole("heading", { level: 1 });
  await expect(heading).toHaveText(t("nav.warehouse"));
  expect((await heading.boundingBox())!.width).toBeLessThan(3);
  const first = (await page.getByRole("tab").first().boundingBox())!;
  expect(first.x).toBeLessThan(200);
  expect((await side.boundingBox())!.x).toBeGreaterThan(first.x + 600);
  await page.getByRole("tab", { name: t("warehouse.tab_operations"), exact: true }).click();
  await expect(side.getByRole("link", { name: t("operations.new_move") })).toBeVisible();
  // No issue or use «on a vehicle» by an operation (customer's decision of 22.11.2026).
  await expect(side.getByRole("link", { name: t("operations.new_issue") })).toHaveCount(0);
  await expect(side.getByRole("link", { name: t("operations.new_consume") })).toHaveCount(0);
  await page.getByRole("tab", { name: t("warehouse.tab_items"), exact: true }).click();
  await expect(side.getByRole("link", { name: t("warehouse.create_item") })).toBeVisible();
  await page.getByRole("tab", { name: t("warehouse.tab_reserves"), exact: true }).click();
  // The reserves have their button there too (customer's remark of 23.12.2026); no link.
  await expect(side.getByRole("button", { name: t("reserves.new"), exact: true })).toBeVisible();
  await expect(side.getByRole("link")).toHaveCount(0);

  // The warehouses of the stock (customer's decisions of 20.11.2026): with two of them a list
  // with marks appears — all, one or several. With all it is one list with the column of the
  // warehouses; with some chosen the stock goes warehouse by warehouse, each under its name.
  const second = ((await ok(page, "POST", `/c/${s.cmp}/locations`, { name: "Чалонг" })).location as { id: string }).id;
  await ok(page, "POST", `/c/${s.cmp}/locations/${second}/contexts`, { type: "warehouse" });
  await page.goto(`${s.base}/warehouse?tab=stock`);
  const where = page.getByRole("button", { name: t("stock.warehouse"), exact: true });
  const choice = page.getByRole("dialog", { name: t("stock.warehouse") });
  const head = (key: string) => page.locator("th").filter({ hasText: new RegExp(`^${t(key)}$`) });
  const lines = page.locator("table tbody tr");
  // Two views (customer's decision of 20.11.2026): by items — one list with the column of the
  // warehouses and no choice of them; by warehouses — a block per warehouse.
  const byPlaces = page.getByRole("button", { name: t("stock.view_places"), exact: true });
  await expect(page.getByRole("button", { name: t("stock.view_items"), exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(where).toHaveCount(0);
  await expect(lines).toHaveCount(1);
  // By items the list of the items is searched while typing and marked.
  await ok(page, "POST", `/c/${s.cmp}/warehouse/items`, { name: "Фильтр", unit: "piece" });
  const which = page.getByRole("button", { name: t("stock.item"), exact: true });
  const list = page.getByRole("dialog", { name: t("stock.item") });
  await expect(which).toContainText(t("stock.all_items"));
  await which.click();
  // Typed on the keys, with no field: the list is narrowed, Backspace takes a letter back.
  // (Latin keys: the test types other letters as inserted text, without key presses.)
  await page.keyboard.type("zzzz");
  await expect(list.getByRole("checkbox")).toHaveCount(1);
  await page.keyboard.press("Backspace");
  await expect(list).toContainText("zzz");
  for (let i = 0; i < 3; i += 1) await page.keyboard.press("Backspace");
  await expect(list.getByRole("textbox")).toHaveCount(0);
  await expect(list.getByRole("checkbox")).toHaveCount(2);
  await page.keyboard.press("Escape");
  await expect(head("stock.tags")).toBeVisible();
  await expect(head("stock.warehouses")).toBeVisible();
  // The main columns stand first; the only unit is named by its identifier.
  await expect(lines.first()).toContainText("AST-");
  await expect(lines.first()).toContainText("Пхукет");
  await expect(head("warehouse.country")).toHaveCount(0);
  await expect(head("stock.category")).toBeVisible();
  // The order of the main columns (customer's remark of 22.11.2026): name, article, description,
  // category, storage place, stock, warehouses; the manufacturer, the country and the tags of
  // the item are among the rest.
  await expect(page.locator("table.stock-table thead th").nth(1)).toHaveText(t("warehouse.article"));
  await expect(page.locator("table.stock-table thead th").nth(2)).toHaveText(t("warehouse.model_characteristic"));
  await expect(page.locator("table.stock-table thead th").nth(4)).toHaveText(t("stock.tags"));
  // The arrow at the end of the heading opens the rest of the columns and closes them.
  await expect(head("stock.cost")).toHaveCount(0);
  await page.getByRole("button", { name: t("stock.more_columns"), exact: true }).click();
  await expect(head("stock.cost")).toBeVisible();
  // The unit was returned by its client with the valuation 60: that is its cost now.
  await expect(lines.first()).toContainText("60 THB");
  await expect(head("warehouse.comment")).toBeVisible();
  await expect(head("warehouse.country")).toBeVisible();
  await expect(head("tags.title")).toBeVisible();
  await page.getByRole("button", { name: t("stock.less_columns"), exact: true }).click();
  await expect(head("stock.cost")).toHaveCount(0);
  // By warehouses every warehouse has its block and the column of the warehouses is gone.
  const block = (name: string) => page.getByRole("region", { name });
  // The view and the choice of its kind stand in the line under the tabs (customer's remark of
  // 23.12.2026): by items — the items, by warehouses — the warehouses.
  const viewLine = page.getByTestId("sub-bar");
  await expect(viewLine.getByRole("group", { name: t("stock.view"), exact: true })).toBeVisible();
  await expect(viewLine.getByRole("button", { name: t("stock.item"), exact: true })).toBeVisible();
  await expect(viewLine.getByRole("button", { name: t("stock.warehouse"), exact: true })).toHaveCount(0);
  await expect(page.locator(".card .segmented")).toHaveCount(0);
  await byPlaces.click();
  await expect(viewLine.getByRole("button", { name: t("stock.warehouse"), exact: true })).toBeVisible();
  await expect(viewLine.getByRole("button", { name: t("stock.item"), exact: true })).toHaveCount(0);
  await expect(where).toContainText(t("stock.all_warehouses"));
  await expect(block("Пхукет").locator("tbody tr")).toHaveCount(1);
  await expect(block("Чалонг")).toContainText(t("stock.empty_here"));
  await expect(head("stock.warehouses")).toHaveCount(0);
  // The search stands at the right end of the line.
  const search = page.getByRole("searchbox", { name: t("search.section_placeholder"), exact: true });
  expect((await search.boundingBox())!.x).toBeGreaterThan((await where.boundingBox())!.x + 300);
  // Both warehouses chosen one by one are «all» again; one — its own block without the column.
  await where.click();
  await choice.getByLabel("Чалонг").check();
  await expect(where).toContainText("Чалонг");
  await expect(block("Чалонг")).toContainText(t("stock.empty_here"));
  await expect(block("Пхукет")).toHaveCount(0);
  await expect(head("stock.warehouses")).toHaveCount(0);
  await choice.getByLabel("Пхукет").click();
  await expect(where).toContainText(t("stock.all_warehouses"));
  await expect(choice.getByLabel(t("stock.all_warehouses"))).toBeChecked();
  await expect(block("Чалонг")).toBeVisible();
  await choice.getByLabel("Пхукет").click();
  await expect(block("Пхукет").locator("tbody tr")).toHaveCount(1);
  await expect(where).toContainText("Пхукет");
  await page.keyboard.press("Escape");
  // The columns stand at the same places in the tables of every warehouse, whatever lies in
  // them (customer's remark of 07.12.2026): a vehicle on the second warehouse, a part on the first.
  const car = (await ok(page, "POST", `/c/${s.cmp}/vehicles`, { name: "Volkswagen Polo of the far shelf", location_id: s.location, odometer_unit: "km" })).vehicle as { id: string; version: number };
  const far = ((await ok(page, "GET", `/c/${s.cmp}/locations`)).locations as { id: string; contexts: { id: string; type: string }[] }[])
    .find((one) => one.id === second)!.contexts.find((one) => one.type === "warehouse")!;
  await ok(page, "POST", `/c/${s.cmp}/vehicles/${car.id}/to-warehouse`, { context_id: far.id, expected_version: car.version });
  await page.goto(`${s.base}/warehouse?tab=stock`);
  await expect(block("Чалонг").getByTestId("stock-vehicle")).toHaveCount(1);
  const starts = (name: string) =>
    block(name).locator("thead th").evaluateAll((all) => all.map((one) => Math.round(one.getBoundingClientRect().left)));
  expect(await starts("Чалонг")).toEqual(await starts("Пхукет"));
  await page.getByRole("button", { name: t("stock.more_columns"), exact: true }).first().click();
  expect(await starts("Чалонг")).toEqual(await starts("Пхукет"));
  await page.getByRole("button", { name: t("stock.less_columns"), exact: true }).first().click();
  await page.getByRole("tab", { name: t("warehouse.tab_storages"), exact: true }).click();
  await expect(page.getByRole("heading", { name: t("operations.settings_title") })).toBeVisible();
  await expect(page.locator("section.card")).toHaveCount(1);
  // A new supplier is made from the list of suppliers itself, in a window (customer's decision
  // of 20.11.2026); there is no separate button.
  await page.goto(`${s.base}/warehouse/receipts/new`);
  await page.locator('select:has(option[value="purchase"])').selectOption("purchase");
  await expect(page.getByRole("button", { name: t("receipts.new_supplier"), exact: true })).toHaveCount(0);
  await page.locator('select:has(option[value="__new"])').selectOption("__new");
  await expect(page.getByRole("dialog", { name: t("receipts.new_supplier_title") })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog", { name: t("receipts.new_supplier_title") })).toHaveCount(0);
  // A receipt is in the main currency by default; in another one the rate of the purchase or
  // what was paid in the main currency is written (customer's decision of 30.12.2026).
  {
    const currency = page.getByLabel(t("receipts.currency"));
    const paidLabel = t("receipts.paid", { currency: "THB" });
    await expect(currency).toHaveValue("THB");
    await expect(page.getByLabel(paidLabel)).toHaveCount(0);
    await currency.selectOption("USD");
    const rate = page.getByLabel(t("receipts.rate", { from: "USD", to: "THB" }));
    await expect(rate).toBeEnabled();
    await page.getByLabel(paidLabel).fill("3400");
    await expect(rate).toBeDisabled();
    await currency.selectOption("THB");
    await expect(page.getByLabel(paidLabel)).toHaveCount(0);
  }

  // A document of a supplier is read into offers (customer's decision of 20.11.2026). The outer
  // service is not chosen yet, so its answer is put here in place of the server's.
  await page.route("**/api/catalog/warehouse-options", async (route) => {
    const answer = await route.fetch();
    await route.fulfill({ response: answer, json: { ...(await answer.json()), invoice_recognition: true } });
  });
  await page.route("**/warehouse/receipts/recognize", (route) =>
    route.fulfill({
      json: {
        supplier_name: "Phuket Parts",
        supplier_tax_number: "",
        supplier_id: null,
        buyer_name: "",
        document_date: "2026-11-12",
        document_number: "INV-77",
        currency: "THB",
        discount: null,
        delivery: null,
        tax: "225.47",
        total: "3446.47",
        sums: { state: "agrees", goods: "3221", difference: "0" },
        warnings: [],
        lines: [
          { name: "Brake pads", article: "BP-1", quantity: "2", unit_cost: "1250.50", costs: { document: "1250.50", with_tax: "1338.04" }, matched_by: "article", item: { id: item.id, name: "Колодки", unit: "piece", accounting: "individual", article: "" }, candidates: [], barcode: "", unit: "", discount: null, tax_rate: null, total: null, differs: false },
          { name: "Oil filter W712", article: "W712", quantity: "4", unit_cost: "180", costs: { document: "180", with_tax: "192.60" }, matched_by: "", item: null, candidates: [], barcode: "", unit: "", discount: null, tax_rate: null, total: null, differs: false },
        ],
      },
    }),
  );
  await page.reload();
  const run = page.getByRole("button", { name: t("recognition.run"), exact: true });
  await expect(run).toHaveCount(0); // no document yet
  await page.locator('input[type="file"]').setInputFiles({
    name: "note.png",
    mimeType: "image/png",
    buffer: Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64)]),
  });
  await run.click();
  const reading = page.locator("section.card").filter({ hasText: t("recognition.title") });
  await expect(reading).toContainText("Phuket Parts");
  // The supplier read is a counterparty: none alike here, so a new one starts with the name read
  // and, once made, is the supplier of the receipt.
  await reading.getByRole("button", { name: t("recognition.supplier_create"), exact: true }).click();
  const window = page.getByRole("dialog", { name: t("receipts.new_supplier_title") });
  await expect(window.locator('input[value="Phuket Parts"]')).toHaveCount(1);
  // A contact is added by its kind first (customer's remark of 25.11.2026).
  await window.getByTestId("contacts-editor").locator("select").first().selectOption("email");
  await window.locator('input[type="email"]').fill("parts@example.com");
  await window.locator('button[type="submit"]').click();
  await expect(window).toHaveCount(0);
  await expect(reading).toContainText(t("recognition.supplier_chosen", { name: "Phuket Parts" }));
  await expect(reading).toContainText("12.11.2026");
  await expect(reading.locator("tbody tr")).toHaveCount(2);
  // The found item is added by a press; the unknown one is made and added.
  await reading.getByRole("button", { name: t("recognition.add"), exact: true }).click();
  await reading.getByRole("button", { name: t("recognition.create"), exact: true }).click();
  await expect(reading.getByText(t("recognition.added"))).toHaveCount(2);
  await expect(page.locator('input[value="1250.50"]')).toHaveCount(1);

  // After the main currency is changed a recalculation of the costs of the stock is offered;
  // refused, they stay as they are (customer's decision of 30.12.2026). The stand has no
  // rates, so the window says so and offers nothing to press but to leave it.
  {
    await page.goto(`${s.base}/finance?tab=accounts`);
    await page.getByRole("button", { name: t("money.main_currency_change"), exact: true }).click();
    const choice = page.getByRole("dialog", { name: t("money.main_currency") });
    await choice.getByRole("textbox").fill("usd");
    await choice.getByRole("option", { name: /USD/ }).click();
    await choice.getByRole("button", { name: t("common.save"), exact: true }).click();
    const offer = page.getByRole("dialog", { name: t("money.revalue_title") });
    await expect(offer.getByTestId("revalue-offer")).toContainText(/THB: .*\d/);
    await expect(offer).toContainText(t("money.revalue_no_rate"));
    await expect(offer.getByRole("button", { name: t("money.revalue_do"), exact: true })).toHaveCount(0);
    await offer.getByRole("button", { name: t("money.revalue_keep"), exact: true }).click();
    await expect(offer).toHaveCount(0);
    await expect(page.getByTestId("accounts-total")).toContainText("USD");
  }
});
