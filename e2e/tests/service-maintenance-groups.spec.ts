import { expect, test } from "@playwright/test";

import { violations } from "../lib/a11y";
import { bangkokIso, createCompany, ok, registerUser, uniqueEmail, waitForServer } from "../lib/api";
import { t } from "../lib/i18n";
import { sideScroll } from "../lib/mobile";

// Customer's decisions of 26.12.2026: one maintenance schedule of a group of vehicles. The groups
// stand in the settings of the garage and are chosen where the maintenance of a vehicle is set up;
// the company here has a rental and no «Service», and needs none for it.
test("a maintenance group keeps the schedule of its vehicles", async ({ page, browser, baseURL }) => {
  await waitForServer(page);
  await registerUser(page, uniqueEmail("groups"), "Анна", "Петрова");
  const s = await createCompany(page);
  const c = `/c/${s.cmp}`;
  const scooter = async (name: string, model: string) =>
    (
      (await ok(page, "POST", `${c}/vehicles`, {
        name,
        location_id: s.location,
        odometer_unit: "km",
        vehicle_type: "motorcycle",
        make_other: "Honda",
        model_other: model,
        year: 2022,
      })).vehicle as { id: string }
    ).id;
  const first = await scooter("Скутер 1", "Click");
  const second = await scooter("Скутер 2", "Click");
  await scooter("Скутер 3", "Click");
  const rule = (vehicle: string, body: Record<string, unknown>) => ok(page, "POST", `${c}/service/vehicles/${vehicle}/maintenance`, body);
  await rule(first, { name: "Моторное масло", system_work: "engine_oil", interval_days: 90 });
  await rule(second, { name: "Масло почаще", system_work: "engine_oil", interval_days: 60 });

  const window = page.getByRole("dialog");
  const press = (name: string) => window.getByRole("button", { name, exact: true }).click();
  const rows = page.getByTestId("group-vehicle");
  const row = (name: string) => rows.filter({ hasText: name });

  // The group is made from the rules of a vehicle that has them.
  await page.goto(`${s.base}/settings`);
  await expect(page.getByRole("link", { name: t("nav.service"), exact: true })).toHaveCount(0);
  await page.getByRole("tab", { name: t("settings.tab_garage"), exact: true }).click();
  await page.getByRole("link", { name: t("settings.maintenance_groups") }).click();
  await expect(page.getByText(t("upkeep.none"))).toBeVisible();
  await page.getByRole("button", { name: t("upkeep.new_group"), exact: true }).click();
  await window.getByLabel(t("tariffs.name"), { exact: true }).first().fill("Скутеры");
  await window.getByLabel(t("upkeep.take_from")).selectOption({ label: "Скутер 1" });
  await press(t("upkeep.take"));
  const rules = window.getByTestId("group-rule");
  await expect(rules).toHaveCount(1);
  await expect(rules.getByLabel(t("service.interval_days"))).toHaveValue("90");
  await window.getByRole("button", { name: t("upkeep.add_rule") }).click();
  const create = window.getByRole("button", { name: t("upkeep.create"), exact: true });
  await expect(create).toBeDisabled();
  // The work that has a rule already is not offered to the second one.
  await expect(rules.last().getByRole("combobox").locator('option[value="system:engine_oil"]')).toHaveCount(0);
  await rules.last().getByRole("combobox").selectOption("system:brake_fluid");
  await rules.last().getByLabel(t("service.interval_days")).fill("365");
  expect(await violations(page)).toEqual([]);
  await create.click();
  await expect(window).toHaveCount(0);

  const group = page.getByTestId("maintenance-group");
  await expect(group).toContainText("Моторное масло");
  await group.getByRole("link", { name: "Скутеры" }).click();
  await expect(page).toHaveURL(/settings\/maintenance-groups\?group=/);

  // The whole model is chosen at once; who has a rule of its own is told, and it is kept.
  await page.getByRole("button", { name: t("upkeep.add_vehicles"), exact: true }).click();
  await window.getByRole("searchbox").fill("click");
  await expect(window.getByTestId("model-choices")).toHaveCount(1);
  await window.getByRole("checkbox", { name: "Скутер 1" }).check();
  await window.getByRole("checkbox", { name: "Скутер 2" }).check();
  await press(t("upkeep.add_chosen", { n: "2" }));
  const own = window.getByTestId("own-rules");
  await expect(own).toContainText("Скутер 2: Масло почаще");
  await expect(own).not.toContainText("Скутер 3");
  await expect(window.getByRole("button", { name: t("upkeep.add_chosen", { n: "2" }), exact: true })).toBeDisabled();
  await own.getByRole("radio", { name: t("upkeep.own_keep") }).check();
  expect(await violations(page)).toEqual([]);
  await press(t("upkeep.add_chosen", { n: "2" }));
  await expect(window).toHaveCount(0);
  await expect(rows).toHaveCount(2);
  await expect(row("Скутер 2")).toContainText(t("upkeep.own"));
  await expect(row("Скутер 1")).not.toContainText(t("upkeep.own"));

  // The third of the same model stands outside and is offered.
  const offer = page.getByTestId("group-offer");
  await expect(offer).toContainText("Скутер 3");
  await offer.getByRole("button", { name: t("common.add") }).click();
  await expect(window.getByRole("checkbox", { name: "Скутер 3" })).toBeChecked();
  await press(t("upkeep.add_chosen", { n: "1" }));
  await expect(rows).toHaveCount(3);
  await expect(offer).toHaveCount(0);
  expect(await violations(page)).toEqual([]);

  // When the works were done last is written for all of them at once.
  await row("Скутер 3").getByRole("button", { name: new RegExp(t("upkeep.last_done")) }).click();
  const works = window.getByTestId("last-done");
  await expect(works).toHaveCount(2);
  await works.first().getByLabel(new RegExp(`^${t("upkeep.mileage", { unit: t("vehicles.unit_km") })}`)).fill("1200");
  expect(await violations(page)).toEqual([]);
  const day = bangkokIso(-100, "00:00").slice(0, 10);
  const [year, month, date] = day.split("-");
  const dates = works.first().getByRole("textbox").first();
  await dates.fill(`${date}.${month}.${year}`);
  await dates.press("Tab");
  await press(t("common.save"));
  await expect(window).toHaveCount(0);
  await expect(row("Скутер 3")).toContainText(t("service.rule_required"));

  // A change of the group goes to its vehicles, but not over the own rule.
  await page.getByRole("button", { name: `${t("common.edit")}: Скутеры` }).click();
  await expect(window).toContainText(t("upkeep.change_note", { n: "3" }));
  await rules.first().getByLabel(t("service.interval_days")).fill("120");
  await press(t("common.save"));
  await expect(window).toHaveCount(0);
  await expect(row("Скутер 3")).not.toContainText(t("service.rule_required"));
  await expect(row("Скутер 2")).toContainText("60");
  await row("Скутер 2").getByRole("button", { name: `${t("upkeep.give_back")}: Масло почаще` }).click();
  await expect(row("Скутер 2")).not.toContainText(t("upkeep.own"));

  // The card of a vehicle knows its group; other intervals there make an own rule.
  await row("Скутер 1").getByRole("link").click();
  // The card is a window over the list (customer's remark of 02.01.2027); its page is behind
  // the sign of the window.
  await page.getByTestId("vehicle-window").getByRole("link", { name: t("cards.open_page"), exact: true }).click();
  const card = page.getByTestId("vehicle-group");
  await expect(card).toContainText("Скутеры");
  await expect(page.getByText(t("upkeep.from_group"), { exact: true })).toHaveCount(2);
  await page.getByRole("button", { name: t("common.edit"), exact: true }).last().click();
  await expect(page.getByText(t("upkeep.rule_note", { name: "Скутеры" }))).toBeVisible();
  await expect(page.getByLabel(t("service.rule_work"))).toBeDisabled();
  await expect(page.getByRole("button", { name: t("service.archive"), exact: true })).toHaveCount(0);
  await page.getByLabel(t("service.interval_days")).fill("45");
  await page.getByRole("button", { name: t("common.save"), exact: true }).click();
  await expect(page.getByRole("button", { name: new RegExp(t("upkeep.give_back")) })).toBeVisible();
  expect(await violations(page)).toEqual([]);

  // Out of the group: the rules stay, and the group may be taken again as the one of the model.
  await card.getByRole("button", { name: t("upkeep.take_out"), exact: true }).click();
  await expect(card).toContainText(t("upkeep.out_note"));
  await card.getByRole("button", { name: t("upkeep.take_out"), exact: true }).click();
  await expect(card).toHaveCount(0);
  await expect(page.getByText(t("upkeep.from_group"), { exact: true })).toHaveCount(0);
  await expect(page.getByText("Моторное масло", { exact: true })).toBeVisible();
  const ready = page.getByTestId("ready-rules");
  const from = ready.getByLabel(t("upkeep.ready_from"));
  const take = ready.getByRole("button", { name: t("upkeep.ready_take"), exact: true });
  await expect(take).toBeDisabled();
  await from.selectOption({ label: t("upkeep.ready_same", { name: "Скутеры" }) });
  await expect(ready).toContainText(t("upkeep.ready_group_note"));
  await take.click();
  await ready.getByRole("radio", { name: t("upkeep.own_replace") }).check();
  expect(await violations(page)).toEqual([]);
  await take.click();
  await expect(card).toContainText("Скутеры");
  await expect(page.getByText(t("upkeep.from_group"), { exact: true })).toHaveCount(2);

  // A new vehicle of the model: the group of the model stands chosen, its rules are seen before
  // they are taken.
  const fourth = await scooter("Скутер 4", "Click");
  await page.goto(`${s.base}/vehicles/${fourth}?tab=service`);
  await expect(from).toHaveValue(/^group:/);
  await expect(ready.getByRole("listitem")).toHaveCount(2);
  // The rules of another vehicle are copied and belong to no group.
  await from.selectOption({ label: "Скутер 2" });
  await expect(ready).toContainText(t("upkeep.ready_vehicle_note"));
  await expect(ready.getByRole("listitem")).toHaveCount(2);
  expect(await violations(page)).toEqual([]);
  await take.click();
  await expect(page.getByText(t("service.no_rules"))).toHaveCount(0);
  await expect(page.getByText("Моторное масло", { exact: true })).toBeVisible();
  await expect(card).toHaveCount(0);
  // Once more: what is here already is kept or replaced by a choice for each rule.
  await from.selectOption({ label: "Скутер 1" });
  await take.click();
  await expect(ready.getByRole("group")).toHaveCount(2);
  await expect(take).toBeDisabled();
  for (const conflict of await ready.getByRole("group").all()) {
    await conflict.getByRole("radio", { name: t("service.keep_existing") }).check();
  }
  await take.click();
  await expect(ready.getByRole("group")).toHaveCount(0);
  await expect(ready).toContainText(t("errors.nothing_changed"));

  // Who only sees the vehicles reads the group and changes nothing; the phone shows it whole.
  const context = await browser.newContext({ baseURL, locale: "ru-RU", timezoneId: "Asia/Bangkok", ignoreHTTPSErrors: true, viewport: { width: 390, height: 844 } });
  const seer = await context.newPage();
  await seer.goto("/");
  await registerUser(seer, uniqueEmail("groups-seer"), "Олег", "Зритель");
  const me = (await ok(seer, "GET", "/me")).user as { public_id: string };
  const invitation = (
    await ok(page, "POST", `${c}/employees/invitations`, {
      target: me.public_id,
      position_name: "Диспетчер",
      rights: ["vehicle.view"].map((permission) => ({ type: "grant", permission })),
    })
  ).invitation as { id: string };
  await ok(seer, "POST", `/invitations/${invitation.id}/accept`);
  await seer.goto(`${s.base}/vehicles/${second}?tab=service`);
  await expect(seer.getByTestId("vehicle-group")).toContainText("Скутеры");
  await expect(seer.getByTestId("vehicle-group").getByRole("link")).toHaveCount(0);
  await expect(seer.getByTestId("ready-rules")).toHaveCount(0);
  await seer.goto(`${s.base}/settings/maintenance-groups`);
  await seer.getByRole("link", { name: "Скутеры" }).click();
  await expect(seer.getByTestId("group-vehicle")).toHaveCount(3);
  await expect(seer.getByTestId("group-vehicles").getByRole("button")).toHaveCount(0);
  await expect(seer.getByTestId("group-rules").getByRole("button")).toHaveCount(0);
  expect(await sideScroll(seer)).toBe(0);
  await context.close();

  // Into the archive: asked once more, the vehicles are let out.
  await page.goto(`${s.base}/settings/maintenance-groups`);
  await group.getByRole("link", { name: "Скутеры" }).click();
  await page.getByRole("button", { name: `${t("common.edit")}: Скутеры` }).click();
  await press(t("service.archive"));
  await expect(window).toContainText(t("upkeep.archive_note", { n: "3" }));
  await press(t("upkeep.archive_anyway"));
  await expect(window).toHaveCount(0);
  await expect(page.getByTestId("group-vehicles")).toHaveCount(0);
});
