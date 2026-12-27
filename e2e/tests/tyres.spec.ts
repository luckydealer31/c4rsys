import { expect, test } from "@playwright/test";

import { violations } from "../lib/a11y";
import { bangkok, bangkokIso, ok, registerUser, uniqueEmail, waitForServer } from "../lib/api";
import { t } from "../lib/i18n";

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

  // Switched on among the applications; with one location — there at once.
  await page.goto(`${c}/company/apps`);
  const application = page.getByRole("checkbox", { name: new RegExp(`^${t("contexts.tyres")} — `) });
  await application.click();
  await expect(application).toBeChecked();
  await expect(page.getByText(t("apps.works_in", { locations: "Пхукет" }))).toBeVisible();
  await clean();
  await page.getByRole("link", { name: t("nav.tyres"), exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`${c}/tyres$`));

  // The usual list, then the prices of the company.
  await page.getByRole("tab", { name: t("tyres.tab_prices"), exact: true }).click();
  await button(t("tyres.starter_fill")).click();
  const price = async (work: string, cells: [string, string][]) => {
    await page.getByRole("navigation", { name: t("tyres.works") }).getByRole("button", { name: work }).click();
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

// Customer's remark of 27.12.2026: an application the company has not connected was not to be
// seen in the location at all. Its page lists every application and switches it on right there.
test("an application is switched on from the page of the location", async ({ page }) => {
  await waitForServer(page);
  await registerUser(page, uniqueEmail("tyre-place"), "Анна", "Петрова");
  const company = (
    await ok(page, "POST", "/companies", { display_name: "Шина", timezone: "Asia/Bangkok", main_currency: "THB" })
  ).company as { public_id: string };
  const c = `/c/${company.public_id}`;
  const place = async (name: string) =>
    ((await ok(page, "POST", `${c}/locations`, { name })).location as { id: string }).id;
  const [first, second] = [await place("Чалонг"), await place("Патонг")];
  for (const module of ["warehouse", "rental"]) {
    await ok(page, "POST", `${c}/modules/${module}/connect`, { locations: [first] });
  }

  // The rows of the applications stand above the schedule, which names the contexts too.
  const row = (type: string) =>
    page.getByRole("table").first().getByRole("row").filter({ has: page.getByText(t(`contexts.${type}`), { exact: true }) });
  const on = (type: string) => row(type).getByRole("button", { name: t("locations.enable_context"), exact: true });
  const off = (type: string) => row(type).getByRole("button", { name: t("locations.disable_context"), exact: true });
  const menu = page.getByRole("link", { name: t("nav.tyres"), exact: true });

  // The company has not connected it: connected together with this location only.
  await page.goto(`${c}/company/locations/${first}`);
  await expect(off("rental")).toBeVisible();
  for (const type of ["service", "tyres"]) {
    await expect(row(type)).toContainText(t("locations.context_absent"));
  }
  await expect(menu).toHaveCount(0);
  await on("tyres").click();
  await expect(row("tyres")).toContainText(t("locations.context_enabled"));
  await expect(menu).toBeVisible();
  // The schedule lists them in the same order, not in the order they were added.
  await expect(page.getByRole("table").nth(1).getByRole("cell", { name: /./ }).filter({
    hasText: new RegExp(`^(${["rental", "tyres", "warehouse"].map((type) => t(`contexts.${type}`)).join("|")})$`),
  })).toHaveText(["rental", "tyres", "warehouse"].map((type) => t(`contexts.${type}`)));
  expect(await violations(page)).toEqual([]);

  // In the second location the application is only added.
  await page.goto(`${c}/company/locations/${second}`);
  await expect(row("tyres")).toContainText(t("locations.context_absent"));
  await on("tyres").click();
  await expect(off("tyres")).toBeVisible();

  // Switched off everywhere and disconnected — the same button brings the context back.
  await off("tyres").click();
  await expect(row("tyres")).toContainText(t("locations.context_disabled"));
  await page.goto(`${c}/company/locations/${first}`);
  await off("tyres").click();
  await expect(on("tyres")).toBeVisible();
  await ok(page, "POST", `${c}/modules/tyres/disconnect`, {});
  await page.reload();
  await on("tyres").click();
  await expect(off("tyres")).toBeVisible();
});
