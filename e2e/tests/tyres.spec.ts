import { expect, test } from "@playwright/test";

import { violations } from "../lib/a11y";
import { bangkok, bangkokIso, ok, registerUser, uniqueEmail, waitForServer } from "../lib/api";
import { t } from "../lib/i18n";
import { doneButton, orderButton } from "../lib/tabs";

// Customer's decision of 26.12.2026 (ТЗ § 25.8): the tyre fitting is an application of its own,
// switched on in each location; the price is of the type of the vehicle, the radius and the
// special tyres; the live queue and the appointments; several executors; an ordinary order.
test("the tyre fitting from the application to the payment", async ({ page }) => {
  await waitForServer(page);
  await registerUser(page, uniqueEmail("tyres"), "Анна", "Петрова");
  // Neither a rental nor a service in this company.
  const company = (
    await ok(page, "POST", "/companies", { display_name: "Шина", timezone: "Asia/Bangkok", main_currency: "THB" })
  ).company as { public_id: string };
  const c = `/c/${company.public_id}`;
  const location = ((await ok(page, "POST", `${c}/locations`, { name: "Пхукет" })).location as { id: string }).id;
  const button = (name: string | RegExp) => page.getByRole("button", { name, exact: true });
  const clean = async () => expect(await violations(page)).toEqual([]);

  // Switched on for the company, then marked in the location; the card says what is to be set up.
  await page.goto(`${c}/company/apps`);
  await button(`${t("apps.connect")}: ${t("contexts.tyres")}`).click();
  await page.getByRole("link", { name: t("apps.mark"), exact: true }).click();
  const application = page.getByRole("checkbox", { name: `${t("contexts.tyres")} — Пхукет`, exact: true });
  await application.click();
  await expect(application).toBeChecked();
  await expect(page.getByRole("region", { name: "Пхукет", exact: true })).toContainText(t("locations.app_needs_work"));
  await clean();
  await page.getByRole("link", { name: t("nav.tyres"), exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`${c}/tyres$`));

  // The usual list, then the prices of the company.
  await page.getByRole("tab", { name: t("tyres.tab_prices"), exact: true }).click();
  await button(t("tyres.starter_fill")).click();
  const price = async (work: string, cells: [string, string][]) => {
    await page.getByRole("group", { name: t("tyres.works") }).getByRole("button", { name: work }).click();
    // The cells of every work are named alike: the table of this one is waited for.
    const table = page.getByRole("form", { name: work, exact: true });
    for (const [cell, value] of cells) await table.getByRole("textbox", { name: cell, exact: true }).fill(value);
    await table.getByRole("button", { name: t("tyres.save_prices"), exact: true }).click();
    await expect(table.getByText(t("common.saved"))).toBeVisible();
  };
  await price("Комплекс: сезонная замена шин", [
    ["Легковой, R16", "1000"],
    ["Легковой, R17", "1200"],
  ]);
  await price("Балансировка", [["Легковой, R16", "100"]]);
  await price("Вентиль", [[`Легковой, ${t("tyres.any_radius")}`, "30"]]);
  await clean();

  await page.getByRole("tab", { name: t("tyres.tab_settings"), exact: true }).click();
  const dialog = page.getByRole("dialog");
  for (const post of ["Пост 1", "Пост 2"]) {
    await button(`${t("tyres.add_post")}: Пхукет`).click();
    await dialog.getByLabel(t("tyres.name")).fill(post);
    await dialog.getByRole("button", { name: t("common.add"), exact: true }).click();
    await expect(page.getByText(post, { exact: true })).toBeVisible();
  }
  await button(t("tyres.settings_special")).click();
  await button(t("common.add")).click();
  await dialog.getByLabel(t("tyres.name")).fill("RunFlat");
  await dialog.getByLabel(t("tyres.percent")).fill("20");
  await dialog.getByRole("button", { name: t("common.add"), exact: true }).click();
  await expect(page.getByText("+20 %")).toBeVisible();
  await clean();

  // A vehicle nobody knows comes without an appointment.
  await page.getByRole("tab", { name: t("tyres.tab_today"), exact: true }).click();
  await button(t("tyres.accept")).click();
  await dialog.getByLabel(t("service.intake_find")).fill("กข 1234");
  await dialog.getByRole("button", { name: t("service.intake_new"), exact: true }).click();
  await dialog.getByRole("button", { name: t("rentals.new_client"), exact: true }).click();
  await dialog.getByLabel(t("vehicles.owner_last_name")).fill("Чайян");
  await dialog.getByLabel(t("vehicles.owner_first_name")).fill("Сомчай");
  await dialog.getByLabel(t("clients.contact_value_phone")).fill("+66811112222");
  await dialog.getByRole("button", { name: "Легковой", exact: true }).click();
  await dialog.getByRole("button", { name: "R16", exact: true }).click();
  await dialog.getByRole("button", { name: /^RunFlat/ }).click();
  await dialog.getByRole("checkbox", { name: /Комплекс/ }).check();
  await dialog.getByRole("checkbox", { name: "Вентиль" }).check();
  await dialog.getByRole("button", { name: t("tyres.fewer", { work: "Вентиль" }), exact: true }).click();
  // 1000 and 20 %; three valves, which special tyres do not make dearer.
  await expect(dialog.locator(".tyre-total")).toContainText("1290 THB");
  await clean();
  await dialog.getByRole("button", { name: t("tyres.accept"), exact: true }).click();
  await expect(dialog).toHaveCount(0);
  const queue = page.getByRole("region", { name: new RegExp(`^${t("tyres.queue")}`) });
  await expect(queue.getByRole("listitem")).toHaveCount(1);
  await expect(queue.getByRole("listitem")).toContainText("Сомчай Чайян");

  // Another one has an appointment for tomorrow and has come today.
  await ok(page, "POST", `${c}/tyres/visits`, {
    location_id: location,
    vehicle: { make_other: "Honda", model_other: "City", plate: "AA 77" },
    client: { kind: "person", first_name: "Иван", last_name: "Петров", contacts: [{ kind: "phone", value: "+66812345678" }] },
    planned_start: bangkokIso(1, "00:00"),
    planned_end: bangkokIso(1, "00:30"),
  });
  await page.reload();
  await button(`${t("tyres.came")}: Honda City AA 77`).click();
  await expect(queue.getByRole("listitem")).toHaveCount(2);
  // It is not its time yet: by the arrival it is the second one.
  await expect(queue.getByRole("listitem").nth(0)).toContainText(t("tyres.next"));
  await expect(queue.getByRole("listitem").nth(0)).toContainText("Чайян");
  await clean();

  // While it stands here it is not accepted again, but may be given a time of the next visit.
  const again = async (opener: string) => {
    await button(opener).click();
    await dialog.getByLabel(t("service.intake_find")).fill("AA 77");
    await dialog.locator(".intake-found button").click();
    await expect(dialog.getByRole("link", { name: t("tyres.open"), exact: true })).toBeVisible();
  };
  await again(t("tyres.accept"));
  await expect(dialog.getByRole("button", { name: t("tyres.accept"), exact: true })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await again(t("tyres.book"));
  await dialog.getByLabel(t("tyres.starts")).fill(bangkok(3, "11:00"));
  await dialog.getByRole("button", { name: t("tyres.book"), exact: true }).click();
  await expect(dialog).toHaveCount(0);

  // Called onto the post by the hint; done by whoever is named.
  const post = page.getByRole("article", { name: "Пост 1" });
  await post.getByRole("button", { name: /^Позвать/ }).click();
  await expect(post).toContainText("Сомчай Чайян");
  await expect(queue.getByRole("listitem")).toHaveCount(1);
  await post.getByRole("button", { name: t("tyres.finish"), exact: true }).click();
  await expect(dialog.getByRole("button", { name: /Анна Петрова$/ })).toHaveAttribute("aria-pressed", "true");
  await clean();
  await dialog.getByRole("button", { name: t("tyres.finish"), exact: true }).click();
  await expect(post).toContainText(t("tyres.free"));

  // The journal, the visit, the order it is paid by.
  await page.getByRole("tab", { name: t("tyres.tab_visits"), exact: true }).click();
  const row = page.getByRole("row", { name: /Чайян/ });
  await expect(row).toContainText("Анна Петрова");
  await expect(row).toContainText("1290 THB");
  await clean();
  await row.getByRole("link").click();
  await expect(page.getByRole("heading", { level: 1 })).toContainText(t("tyres.state_done"));
  await clean();
  await page.getByRole("link", { name: t("tyres.to_payment"), exact: true }).click();
  const lines = page.getByTestId("order-lines");
  await expect(lines).toContainText(t("contexts.tyres"));
  await expect(lines).toContainText(t("tyres.state_done"));
  // The company has neither a service nor a warehouse: the order offers nothing of theirs.
  await expect(page.getByText(`+ ${t("orders.add_work")}`)).toHaveCount(0);
  await expect(page.getByText(`+ ${t("orders.add_goods")}`)).toHaveCount(0);

  // The vehicle comes again: into the same order, with the size of the last time.
  await button(`+ ${t("contexts.tyres")}`).click();
  await dialog.getByLabel(t("service.intake_find")).fill("1234");
  await dialog.locator(".intake-found button").click();
  await expect(dialog.getByRole("button", { name: "R16", exact: true })).toHaveAttribute("aria-pressed", "true");
  await dialog.getByRole("checkbox", { name: "Балансировка" }).check();
  await expect(dialog.locator(".tyre-total")).toContainText("480 THB");
  await dialog.getByRole("button", { name: t("tyres.accept"), exact: true }).click();
  await expect(lines.getByRole("row")).toHaveCount(2);
  await expect(lines).toContainText(t("tyres.state_waiting"));
  await expect(page.getByText(t("orders.condition_not_finished_tyre_visit"))).toBeVisible();
  await clean();
});

// Customer's decision of 29.12.2026: the works stand as tabs in the line under the tabs of the
// section, the table of prices is as wide as the page; the archived works are behind a switch.
test("the works of the tyre fitting are tabs over their prices", async ({ page }) => {
  await waitForServer(page);
  await registerUser(page, uniqueEmail("tyretabs"), "Анна", "Петрова");
  const company = (
    await ok(page, "POST", "/companies", { display_name: "Шина", timezone: "Asia/Bangkok", main_currency: "THB" })
  ).company as { public_id: string };
  const c = `/c/${company.public_id}`;
  const location = ((await ok(page, "POST", `${c}/locations`, { name: "Пхукет" })).location as { id: string }).id;
  await ok(page, "POST", `${c}/modules/tyres/connect`, { locations: [location] });
  await ok(page, "POST", `${c}/tyres/starter`, { language: "ru" });

  await page.setViewportSize({ width: 1552, height: 900 });
  await page.goto(`${c}/tyres?tab=prices`);
  const bar = page.getByTestId("sub-bar");
  const tabs = bar.getByRole("group", { name: t("tyres.works"), exact: true });
  const tab = (name: string) => tabs.getByRole("button", { name, exact: true });
  const table = (name: string) => page.getByRole("form", { name, exact: true });
  const names = async () => (await tabs.getByRole("button").allTextContents()).map((name) => name.trim());
  const first = "Комплекс: сезонная замена шин";
  await expect(tab(first)).toHaveAttribute("aria-pressed", "true");
  await expect(table(first)).toBeVisible();
  const [line, card] = [(await bar.boundingBox())!, (await table(first).boundingBox())!];
  expect(Math.abs(card.width - line.width)).toBeLessThan(1);
  await tab("Балансировка").click();
  await expect(table("Балансировка")).toBeVisible();
  const archived = bar.getByRole("switch", { name: t("rentals.catalog_archived"), exact: true });
  await expect(archived).toHaveCount(0);

  // Put away, a work leaves the line; the switch shows it after the others, and it is brought back.
  const dialog = page.getByRole("dialog");
  await page.getByRole("button", { name: `${t("common.edit")}: Балансировка`, exact: true }).click();
  await dialog.getByRole("button", { name: t("service.archive"), exact: true }).click();
  await expect(tab("Балансировка")).toHaveCount(0);
  await expect(table(first)).toBeVisible();
  await expect(archived).not.toBeChecked();
  await archived.click();
  const away = tab(`Балансировка — ${t("tariffs.archived")}`);
  expect((await names()).at(-1)).toContain("Балансировка");
  await away.click();
  await expect(table("Балансировка")).toContainText(t("tariffs.archived"));
  expect(await violations(page)).toEqual([]);
  // The address of an archived work shows it by itself.
  await page.reload();
  await expect(archived).toBeChecked();
  await page.getByRole("button", { name: `${t("common.edit")}: Балансировка`, exact: true }).click();
  await dialog.getByRole("button", { name: t("service.restore"), exact: true }).click();
  await expect(tab("Балансировка")).toBeVisible();
  await expect(archived).toHaveCount(0);

  // The button of the section puts them in the user's order, and the page opens on the first.
  const usual = await names();
  await orderButton(page).click();
  await tab("Балансировка").focus();
  const kept = page.waitForResponse((r) => r.url().endsWith("/api/me") && r.request().method() === "PATCH");
  await page.keyboard.press("ArrowLeft");
  expect((await kept).status()).toBe(200);
  for (let left = usual.indexOf("Балансировка") - 1; left > 0; left -= 1) await page.keyboard.press("ArrowLeft");
  const own = ["Балансировка", ...usual.filter((name) => name !== "Балансировка")];
  await expect.poll(names).toEqual(own);
  await doneButton(page).click();
  await page.waitForLoadState("networkidle");
  await page.goto(`${c}/tyres?tab=prices`);
  await expect(table("Балансировка")).toBeVisible();
  expect(await names()).toEqual(own);

  // More works than one line holds: the tabs go to the next line, the switch and the button stay
  // at the first; nothing pushes the page sideways, on a phone either.
  const more = ["Правка диска", "Мойка колёс", "Шиповка", "Герметик", "Подкачка азотом", "Датчик давления", "Хранение шин", "Утилизация шин"];
  for (const name of more) await ok(page, "POST", `${c}/tyres/works`, { name, kind: "wheel", by_radius: true, surcharged: true });
  const { entry } = (await ok(page, "POST", `${c}/tyres/works`, { name: "Старая работа", kind: "wheel", by_radius: true, surcharged: true })) as {
    entry: { id: string; version: number };
  };
  await ok(page, "PATCH", `${c}/tyres/works/${entry.id}`, { archived: true, expected_version: entry.version });
  await page.reload();
  await expect(tab("Утилизация шин")).toBeVisible();
  const middle = async (what: ReturnType<typeof tab>) => {
    const box = (await what.boundingBox())!;
    return box.y + box.height / 2;
  };
  const top = await middle(tab("Балансировка"));
  expect((await middle(tab("Утилизация шин"))) - top).toBeGreaterThan(30);
  for (const beside of [bar.locator(".switch"), bar.getByRole("button", { name: t("tyres.add_work"), exact: true })])
    expect(Math.abs((await middle(beside)) - top)).toBeLessThan(8);
  for (const width of [1552, 1000, 390]) {
    await page.setViewportSize({ width, height: 900 });
    await expect(tab("Утилизация шин")).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
  }
});

// The starting set «Tyre fitter» works on the posts without the prices and the orders.
test("the tyre fitter sees neither the prices nor the orders", async ({ page, browser, baseURL }) => {
  await waitForServer(page);
  await registerUser(page, uniqueEmail("tyre-boss"), "Анна", "Петрова");
  const company = (
    await ok(page, "POST", "/companies", { display_name: "Шина", timezone: "Asia/Bangkok", main_currency: "THB" })
  ).company as { public_id: string };
  const c = `/c/${company.public_id}`;
  const location = ((await ok(page, "POST", `${c}/locations`, { name: "Пхукет" })).location as { id: string }).id;
  await ok(page, "POST", `${c}/modules/tyres/connect`, { locations: [location] });
  await ok(page, "POST", `${c}/tyres/starter`, { language: "ru" });
  type Named = { id: string; name: string };
  const catalog = (await ok(page, "GET", `${c}/tyres/catalog`)) as unknown as { works: Named[]; vehicle_types: Named[] };
  const [work, car] = [catalog.works[0]!.id, catalog.vehicle_types[0]!.id];
  await ok(page, "PUT", `${c}/tyres/prices`, {
    work_id: work,
    location_id: null,
    cells: [{ vehicle_type_id: car, radius: "16", price: "1000", was: null }],
  });
  await ok(page, "POST", `${c}/tyres/posts`, { location_id: location, name: "Пост 1" });
  await ok(page, "POST", `${c}/tyres/visits`, {
    location_id: location,
    vehicle: { make_other: "Honda", model_other: "City", plate: "AA 77" },
    client: { kind: "person", first_name: "Иван", last_name: "Петров", contacts: [{ kind: "phone", value: "+66812345678" }] },
    vehicle_type_id: car,
    radius: "16",
    works: [{ work_id: work }],
  });

  const own = await browser.newContext({ baseURL, locale: "ru-RU", timezoneId: "Asia/Bangkok", ignoreHTTPSErrors: true });
  const fitter = await own.newPage();
  await fitter.goto("/");
  await registerUser(fitter, uniqueEmail("tyre-fitter"), "Олег", "Мастеров");
  const me = (await ok(fitter, "GET", "/me")).user as { public_id: string };
  const invitation = (
    await ok(page, "POST", `${c}/employees/invitations`, {
      target: me.public_id,
      position_name: "Шиномонтажник",
      rights: [{ type: "set", set: "tyre_fitter" }],
    })
  ).invitation as { id: string };
  await ok(fitter, "POST", `/invitations/${invitation.id}/accept`);

  await fitter.goto(`${c}/tyres`);
  await expect(fitter.getByRole("tab")).toHaveText([t("tyres.tab_today"), t("tyres.tab_visits")]);
  await expect(fitter.getByRole("button", { name: t("tyres.accept"), exact: true })).toHaveCount(0);
  const post = fitter.getByRole("article", { name: "Пост 1" });
  await post.getByRole("button", { name: /^Позвать/ }).click();
  await expect(post).toContainText("Комплекс");
  await expect(fitter.getByText(/THB|Петров/)).toHaveCount(0);
  await post.getByRole("link", { name: /Honda City/ }).click();
  await expect(fitter.getByRole("heading", { level: 1 })).toContainText(t("tyres.state_in_progress"));
  await expect(fitter.getByText("№ 1", { exact: true })).toBeVisible();
  await expect(fitter.getByRole("link", { name: "№ 1", exact: true })).toHaveCount(0);
  await fitter.getByRole("button", { name: t("tyres.finish"), exact: true }).click();
  await fitter.getByRole("dialog").getByRole("button", { name: t("tyres.finish"), exact: true }).click();
  await expect(fitter.getByRole("heading", { level: 1 })).toContainText(t("tyres.state_done"));
  await expect(fitter.getByRole("link", { name: t("tyres.to_payment"), exact: true })).toHaveCount(0);
  await expect(fitter.getByText(/THB/)).toHaveCount(0);
  expect(await violations(fitter)).toEqual([]);
  await own.close();
});

// Customer's decisions of 28.12.2026: the locations and the applications are one tab of two pages.
// The company switches on the applications it needs in the catalog; the cards of the locations
// offer only those.
test("the applications are switched on for the company, then marked in the locations", async ({ page, browser, baseURL }) => {
  await waitForServer(page);
  await registerUser(page, uniqueEmail("tyre-place"), "Анна", "Петрова");
  const company = (
    await ok(page, "POST", "/companies", { display_name: "Шина", timezone: "Asia/Bangkok", main_currency: "THB" })
  ).company as { public_id: string };
  const c = `/c/${company.public_id}`;
  for (const name of ["Патонг", "Чалонг"]) await ok(page, "POST", `${c}/locations`, { name });
  const mark = (type: string, place: string) =>
    page.getByRole("checkbox", { name: `${t(`contexts.${type}`)} — ${place}`, exact: true });
  const card = (place: string) => page.getByRole("region", { name: place, exact: true });
  const menu = page.getByRole("link", { name: t("nav.tyres"), exact: true });

  const search = page.getByRole("searchbox", { name: t("search.section_placeholder") }).first();
  // One button of an application: «Switch on», «On», and «Switch off» under the pointer.
  const press = (words: "connect" | "enabled" | "disconnect", type: string) =>
    page.getByRole("button", { name: `${t(`apps.${words}`)}: ${t(`contexts.${type}`)}`, exact: true });
  const switchOff = async (type: string) => {
    await press("enabled", type).hover();
    await press("disconnect", type).click();
  };

  // A new company has no application: the cards offer nothing and lead to the catalog.
  await page.goto(`${c}/company/locations`);
  await expect(page.getByRole("checkbox")).toHaveCount(0);
  await expect(card("Чалонг")).toContainText(t("locations.company_no_apps"));
  await card("Чалонг").getByRole("link", { name: t("locations.choose_apps"), exact: true }).click();
  await expect(page).toHaveURL(/\/company\/apps$/);
  // Only the applications that work, in cards of one size (customer's decision of 28.12.2026).
  const cards = page.locator(".app-card");
  await expect(cards).toHaveCount(4);
  const size = async () => {
    const boxes = await cards.evaluateAll((all) => all.map((one) => one.getBoundingClientRect()).map((r) => [r.width, r.height]));
    for (const [width, height] of boxes) {
      expect(Math.abs(width - boxes[0][0])).toBeLessThan(1);
      expect(Math.abs(height - boxes[0][1])).toBeLessThan(1);
    }
    // The names are written in full.
    for (const name of await cards.locator("h3").all())
      expect(await name.evaluate((one) => one.scrollWidth <= one.clientWidth)).toBe(true);
    return boxes[0];
  };
  const [cardWidth, cardHeight] = await size();
  expect(await violations(page)).toEqual([]);

  // A press on the card, not only on its button, opens the window with everything about it.
  const about = page.getByRole("dialog", { name: t("contexts.tyres"), exact: true });
  await card(t("contexts.tyres")).click({ position: { x: 40, y: 100 } });
  for (const text of ["developer", "version", "updated", "description", "features", "news", "details_tyres"])
    await expect(about).toContainText(t(`apps.${text}`));
  await expect(about).toContainText("c4rsys");
  expect(await violations(page)).toEqual([]);
  await page.keyboard.press("Escape");
  await expect(about).toHaveCount(0);

  // The search of the catalog; what is found is switched on for the company.
  await search.fill(t("contexts.tyres"));
  await search.press("Enter");
  await expect(page.locator(".app-card")).toHaveCount(1);
  await press("connect", "tyres").click();
  await expect(card(t("contexts.tyres")).getByRole("link", { name: t("apps.mark"), exact: true })).toBeVisible();
  await expect(about).toHaveCount(0);
  await search.fill("");
  await expect(cards).toHaveCount(4);
  const [widthOn, heightOn] = await size();
  expect(Math.abs(widthOn - cardWidth) + Math.abs(heightOn - cardHeight)).toBeLessThan(1);
  await press("connect", "warehouse").click();
  // Just switched on, it says so though the pointer is still there; then the pointer comes again.
  await expect(press("enabled", "warehouse")).toBeVisible();
  await page.mouse.move(0, 0);
  await press("enabled", "warehouse").hover();
  await expect(press("disconnect", "warehouse")).toBeVisible();
  expect(await violations(page)).toEqual([]);
  await page.mouse.move(0, 0);
  await expect(press("enabled", "warehouse")).toBeVisible();
  expect(await violations(page)).toEqual([]);
  await expect(menu).toHaveCount(0);

  // The choice of what is shown and the order (customer's decision of 28.12.2026).
  const names = cards.locator("h3");
  const words = (...types: string[]) => types.map((type) => t(`contexts.${type}`));
  const byName = words("rental", "service", "tyres", "warehouse").sort((a, b) => a.localeCompare(b, "ru"));
  await expect(names).toHaveText(byName);
  const order = page.getByRole("combobox", { name: t("apps.order"), exact: true });
  const show = page.getByRole("combobox", { name: t("apps.show"), exact: true });
  await order.selectOption("updated");
  await expect(names.last()).toHaveText(t("contexts.warehouse"));
  await order.selectOption("on");
  await expect(names.first()).toHaveText(words("tyres", "warehouse").sort((a, b) => a.localeCompare(b, "ru"))[0]);
  await show.selectOption("off");
  await expect(names).toHaveText(words("rental", "service"));
  await show.selectOption("on");
  await expect(cards).toHaveCount(2);
  expect(await violations(page)).toEqual([]);

  // The cards of the locations offer those two only; on in one location, then in the other.
  await page.getByRole("button", { name: t("company.tab_locations"), exact: true }).click();
  for (const place of ["Патонг", "Чалонг"])
    await expect(card(place).locator("label")).toHaveText([t("contexts.tyres"), t("contexts.warehouse")]);
  await mark("tyres", "Чалонг").click();
  await expect(mark("tyres", "Чалонг")).toBeChecked();
  await expect(mark("tyres", "Патонг")).not.toBeChecked();
  // The cards have one look (customer's remark of 31.12.2026): an application that is off has
  // no description, its second line is empty, so the rows and the cards are of one height.
  await expect(card("Патонг")).not.toContainText(t("apps.about_tyres"));
  const heights = async (place: string) => {
    const rows = await card(place).locator(".app-row").evaluateAll((all) => all.map((row) => row.getBoundingClientRect().height));
    return { rows, whole: (await card(place).boundingBox())!.height };
  };
  const [off, on] = [await heights("Патонг"), await heights("Чалонг")];
  expect(Math.abs(off.rows[0] - on.rows[0])).toBeLessThan(1);
  expect(Math.abs(off.whole - on.whole)).toBeLessThan(1);
  // The icon stands by the name; the second line goes under both of them.
  const row = card("Чалонг").locator(".app-row").first();
  const [iconAt, nameAt, noteAt] = [(await row.locator("svg, img").first().boundingBox())!, (await row.locator("label").boundingBox())!, (await row.locator(".app-note").boundingBox())!];
  expect(Math.abs(iconAt.y + iconAt.height / 2 - (nameAt.y + nameAt.height / 2))).toBeLessThan(3);
  expect(Math.abs(noteAt.x - iconAt.x)).toBeLessThan(2);
  expect(noteAt.y).toBeGreaterThanOrEqual(iconAt.y + iconAt.height - 9);
  await expect(menu).toBeVisible();
  await mark("tyres", "Патонг").click();
  await expect(mark("tyres", "Патонг")).toBeChecked();
  await mark("warehouse", "Чалонг").click();
  await expect(card("Чалонг")).toContainText(t("locations.app_ready"));
  expect(await violations(page)).toEqual([]);

  // Working in a location, it is not switched off for the company.
  await page.getByRole("button", { name: t("company.tab_apps"), exact: true }).click();
  await expect(card(t("contexts.tyres"))).toContainText(`${t("apps.works_in")}: Патонг, Чалонг`);
  await switchOff("tyres");
  await expect(about.getByRole("alert")).toContainText(t("errors.module_has_contexts"));
  await expect(about).toContainText("Патонг, Чалонг");
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: t("company.tab_locations"), exact: true }).click();

  // Off everywhere; the section stays in the menu for its history (decision of 24.10.2026).
  for (const place of ["Патонг", "Чалонг"]) {
    await mark("tyres", place).click();
    await expect(mark("tyres", place)).not.toBeChecked();
  }
  await expect(menu).toBeVisible();

  // Now it may leave the company: it disappears from the cards and comes back with the catalog.
  await page.getByRole("button", { name: t("company.tab_apps"), exact: true }).click();
  await switchOff("tyres");
  await expect(press("connect", "tyres")).toBeVisible();
  await page.getByRole("button", { name: t("company.tab_locations"), exact: true }).click();
  await expect(card("Чалонг").locator("label")).toHaveText([t("contexts.warehouse")]);
  await page.getByRole("button", { name: t("company.tab_apps"), exact: true }).click();
  await press("connect", "tyres").click();
  await expect(press("enabled", "tyres")).toBeVisible();
  await page.getByRole("button", { name: t("company.tab_locations"), exact: true }).click();
  await mark("tyres", "Чалонг").click();
  await expect(mark("tyres", "Чалонг")).toBeChecked();

  // The search of the section looks at the names and at what works there.
  await search.fill(t("contexts.tyres"));
  await search.press("Enter");
  await expect(card("Чалонг")).toBeVisible();
  await expect(card("Патонг")).toHaveCount(0);
  await search.fill("");
  await expect(card("Патонг")).toBeVisible();

  // The pencil opens the location in a window over the list (customer's decision of
  // 01.01.2027): its data and hours, without the applications; the sign beside the title of
  // the window leads to its page.
  const listOfLocations = page.url();
  await card("Чалонг").getByRole("link", { name: t("common.edit"), exact: true }).click();
  const locationWindow = page.getByRole("dialog");
  await expect(locationWindow.getByTestId("location-window").getByLabel(t("locations.name"))).toHaveValue("Чалонг");
  expect(page.url()).toBe(listOfLocations);
  await expect(locationWindow.getByRole("checkbox")).toHaveCount(0);
  await expect(locationWindow.getByRole("link", { name: `← ${t("company.tab_locations")}` })).toHaveCount(0);
  // Saved with nothing changed is saved all the same: no error is shown, in any form
  // (customer's decision of 01.01.2027).
  await locationWindow.getByRole("button", { name: t("common.save"), exact: true }).click();
  await expect(page.getByRole("alert")).toHaveCount(0);
  // The window is named by the location: its name is a field at the top with the address
  // beside it, then the time zone, then the hours — the word stands once, and the location has
  // no hours of its own: every application is a line that opens in its place into the days
  // (customer's remarks and decisions of 01.01.2027).
  {
    const place = async (label: string) => (await locationWindow.getByLabel(label, { exact: true }).boundingBox())!;
    const [name, address, zone] = [
      await place(t("locations.name")), await place(t("locations.address")), (await locationWindow.locator(".location-zone").boundingBox())!,
    ];
    expect(Math.abs(name.y - address.y)).toBeLessThan(8);
    expect(address.x).toBeGreaterThan(name.x + name.width);
    expect(zone.y).toBeGreaterThan(name.y + name.height);
    await expect(locationWindow.locator("h2, h3, button, label").filter({ hasText: t("locations.schedule_title") })).toHaveCount(1);
    await expect(locationWindow.getByRole("button", { name: t("locations.schedule_title") })).toHaveCount(0);
    const app = locationWindow.getByTestId("hours-tyres");
    const row = app.getByRole("button", { expanded: false });
    await expect(row).toContainText(t("locations.hours_always"));
    const below = locationWindow.locator(".hours-app").last();
    const before = (await below.boundingBox())!.y;
    await row.click();
    // What stands under the opened application moves down.
    if ((await locationWindow.locator(".hours-app").count()) > 1 && (await below.getAttribute("data-testid")) !== "hours-tyres")
      expect((await below.boundingBox())!.y).toBeGreaterThan(before + 100);
    const mon = t("tasks.weekday_1");
    await app.getByLabel(`${mon} ${t("locations.hours_from")}`, { exact: true }).fill("09:00");
    await app.getByLabel(`${mon} ${t("locations.hours_to")}`, { exact: true }).fill("18:00");
    await app.locator(".hours-day").first().getByRole("button", { name: t("locations.hours_add_break"), exact: true }).click();
    await expect(app.getByLabel(`${mon} ${t("locations.hours_break")} ${t("locations.hours_from")}`, { exact: true })).toHaveValue("13:00");
    await app.locator(".hours-day").last().getByRole("button", { name: t("locations.hours_make_closed"), exact: true }).click();
    const summary = `${mon} 09:00–18:00, ${t("locations.hours_break")} 13:00–14:00`;
    await expect(app.locator(".hours-summary")).toContainText(summary);
    await expect(app.locator(".hours-summary")).toContainText(`${t("tasks.weekday_7")} ${t("locations.hours_closed")}`);
    // One button saves it all: there is no button of the hours alone.
    await expect(locationWindow.getByRole("button", { name: t("common.save"), exact: true })).toHaveCount(1);
    const saved = page.waitForResponse((r) => r.request().method() === "PUT" && /\/contexts\/[0-9a-f-]+\/schedule$/.test(r.url()));
    await locationWindow.getByRole("button", { name: t("common.save"), exact: true }).click();
    expect((await saved).status()).toBe(200);
    await expect(page.getByRole("alert")).toHaveCount(0);
    await page.reload();
    await card("Чалонг").getByRole("link", { name: t("common.edit"), exact: true }).click();
    await expect(locationWindow.getByTestId("hours-tyres").locator(".hours-summary")).toContainText(summary);
    await locationWindow.getByTestId("hours-tyres").getByRole("button", { expanded: false }).click();
  }
  // «To the archive» stands beside «Save» and is undone by «Restore»; the state is named
  // «In the archive» (customer's decision of 02.01.2027).
  {
    const state = locationWindow.locator(".location-zone .badge");
    await expect(state).toHaveText(t("locations.state_active"));
    await locationWindow.getByRole("button", { name: t("locations.deactivate"), exact: true }).click();
    await expect(state).toHaveText(t("locations.state_deactivated"));
    await expect(locationWindow.getByRole("button", { name: t("locations.deactivate"), exact: true })).toHaveCount(0);
    await locationWindow.getByRole("button", { name: t("locations.restore"), exact: true }).click();
    await expect(state).toHaveText(t("locations.state_active"));
    await expect(page.getByRole("alert")).toHaveCount(0);
  }
  if (await locationWindow.count()) await page.keyboard.press("Escape");
  await expect(locationWindow).toHaveCount(0);
  await card("Чалонг").getByRole("link", { name: t("common.edit"), exact: true }).click();
  await locationWindow.getByRole("link", { name: t("cards.open_page"), exact: true }).click();
  await expect(page).toHaveURL(/\/company\/locations\/[0-9a-f-]+$/);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByLabel(t("locations.name"))).toHaveValue("Чалонг");
  await page.getByRole("link", { name: `← ${t("company.tab_locations")}` }).click();
  await expect(card("Чалонг")).toBeVisible();

  // An employee without the rights sees what works in the locations and no marks.
  const visitor = await browser.newContext({ baseURL });
  const plain = await visitor.newPage();
  await plain.goto("/");
  await registerUser(plain, uniqueEmail("tyre-plain"), "Пётр", "Иванов");
  const me = (await ok(plain, "GET", "/me")).user as { public_id: string };
  const invitation = (
    await ok(page, "POST", `${c}/employees/invitations`, {
      target: me.public_id,
      position_name: "Мастер",
      rights: [{ type: "grant", permission: "tyres.view" }],
    })
  ).invitation as { id: string };
  await ok(plain, "POST", `/invitations/${invitation.id}/accept`, {});
  await plain.goto(`${c}/company/locations`);
  await expect(plain.getByRole("region", { name: "Чалонг", exact: true })).toContainText(t("contexts.tyres"));
  await expect(plain.getByRole("region", { name: "Патонг", exact: true })).toContainText(t("locations.no_apps"));
  await expect(plain.getByRole("checkbox")).toHaveCount(0);
  await expect(plain.getByRole("button", { name: t("locations.create_title") })).toHaveCount(0);
  await expect(plain.getByRole("button", { name: t("company.tab_apps"), exact: true })).toHaveCount(0);
  await visitor.close();

  // On a phone the marks stay on the screen.
  await page.setViewportSize({ width: 390, height: 844 });
  const box = (await mark("tyres", "Чалонг").boundingBox())!;
  expect(box.x + box.width).toBeLessThanOrEqual(390);

  // A finger does not hover: the first press shows «Switch off», one elsewhere takes it back, the
  // second one on the button does it.
  const phone = await browser.newContext({
    baseURL,
    storageState: await page.context().storageState(),
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
  });
  const touch = await phone.newPage();
  const tap = (words: "connect" | "enabled" | "disconnect") =>
    touch.getByRole("button", { name: `${t(`apps.${words}`)}: ${t("contexts.rental")}`, exact: true });
  await touch.goto(`${c}/company/apps`);
  await tap("connect").tap();
  await tap("enabled").tap();
  await expect(tap("disconnect")).toBeVisible();
  await touch.getByText(t("apps.intro")).tap();
  await expect(tap("enabled")).toBeVisible();
  await tap("enabled").tap();
  await tap("disconnect").tap();
  await expect(tap("connect")).toBeVisible();
  await phone.close();
});
