import { expect, test } from "@playwright/test";

import { violations } from "../lib/a11y";
import { bangkokIso, createCompany, ok, registerUser, uniqueEmail, waitForServer } from "../lib/api";
import { t } from "../lib/i18n";
import { sideScroll } from "../lib/mobile";

// Customer's decision of 25.12.2026: one press adds the works usually done together with their
// parts; the catalog is divided into groups.
test("a set of works is added with its parts by one press", async ({ page }) => {
  await waitForServer(page);
  await registerUser(page, uniqueEmail("sets"), "Анна", "Петрова");
  const s = await createCompany(page);
  const c = `/c/${s.cmp}`;
  await ok(page, "POST", `${c}/modules/service/connect`, { locations: [s.location] });
  for (const [name, system] of [["Замена масла", "engine_oil"], ["Замена фильтра", null], ["Тормозная жидкость", "brake_fluid"], ["Мойка", null]]) {
    await ok(page, "POST", `${c}/service/works`, { name, system_work: system, pricing: "fixed", price: "500" });
  }
  await ok(page, "POST", `${c}/modules/warehouse/connect`, { locations: [s.location] });
  const context = ((await ok(page, "GET", `${c}/warehouse/storages`)).storages as { context_id: string }[])[0]!.context_id;
  const receive = async (item: string, quantity: string | number) => {
    const receipt = (
      await ok(page, "POST", `${c}/warehouse/receipts`, {
        source: "purchase",
        context_id: context,
        lines: [{ item_id: item, quantity, unit_cost: "200", sale_price: "350" }],
      })
    ).receipt as { id: string; version: number };
    await ok(page, "POST", `${c}/warehouse/receipts/${receipt.id}/post`, { expected_version: receipt.version });
  };
  const item = async (name: string, unit: string) => ((await ok(page, "POST", `${c}/warehouse/items`, { name, unit })).item as { id: string }).id;
  await receive(await item("Масло 10W-40", "liter"), "3");
  const filter = await item("Фильтр масляный", "piece");

  const window = page.getByRole("dialog");
  const button = (key: string) => window.getByRole("button", { name: t(key), exact: true });
  const press = (key: string) => button(key).click();
  const box = (name: string | RegExp) => window.getByRole("checkbox", { name: new RegExp(name) });

  // The catalog is divided into groups.
  await page.goto(`${s.base}/service?tab=catalog`);
  const catalog = page.getByTestId("work-catalog");
  const bar = page.getByTestId("sub-bar");
  await bar.getByRole("button", { name: t("service.groups"), exact: true }).click();
  await window.getByRole("button", { name: `+ ${t("service.group_idea_engine")}`, exact: true }).click();
  await box("Замена масла").check();
  await box("Замена фильтра").check();
  expect(await violations(page)).toEqual([]);
  await press("service.create_group");
  await expect(window).toContainText(t("service.group_works", { n: "2" }));
  await page.keyboard.press("Escape");
  await expect(catalog.getByTestId("work-group")).toHaveCount(2);
  await expect(catalog.getByTestId("work-group").first()).toContainText(t("service.group_idea_engine"));
  await expect(catalog.getByTestId("work-group").first()).toContainText("Замена фильтра");
  await expect(catalog.getByTestId("work-group").last()).toContainText("Мойка");

  // A set: works, and under each of them its usual parts.
  const sets = page.getByTestId("work-sets");
  await bar.getByRole("button", { name: t("service.list_sets"), exact: true }).click();
  await expect(page).toHaveURL(/tab=catalog&list=sets/);
  await bar.getByRole("button", { name: t("service.new_set"), exact: true }).click();
  await window.getByLabel(t("tariffs.name")).fill("ТО-1");
  const line = (name: string) => window.getByRole("group", { name, exact: true });
  for (const [work, part, quantity] of [["Замена масла", "Масло 10W-40", "4"], ["Замена фильтра", "Фильтр масляный", "1"], ["Мойка", "", ""]]) {
    await window.getByRole("combobox", { name: t("service.set_add_work"), exact: true }).selectOption({ label: `${work} · 500 THB` });
    if (!part) continue;
    await line(work!).getByRole("button", { name: `+ ${t("service.set_add_part")}`, exact: true }).click();
    await line(work!).getByLabel(t("receipts.add_item")).fill(part);
    await line(work!).getByRole("button", { name: part, exact: true }).click();
    await line(work!).getByLabel(new RegExp(`^${part}`)).fill(quantity!);
  }
  expect(await violations(page)).toEqual([]);
  await press("service.create_set");
  await expect(window).toHaveCount(0);
  await expect(sets).toContainText("Масло 10W-40, 4");

  // One press in the card adds the works, and the parts there are; the rest is not lost.
  const op = (
    await ok(page, "POST", `${c}/service/operations`, { vehicle_card_id: s.vehicle, location_id: s.location, client_id: s.client, reason: "Плановое ТО" })
  ).operation as { id: string };
  await page.goto(`${s.base}/service/operations/${op.id}`);
  const works = page.getByTestId("service-job");
  await page.getByTestId("next-step").getByRole("button", { name: t("service.accept"), exact: true }).click();
  await page.getByTestId("next-step").getByRole("button", { name: t("service.add_job"), exact: true }).click();
  const choice = window.getByRole("combobox", { name: t("service.work_or_set"), exact: true });
  await choice.selectOption({ label: "ТО-1" });
  await box("Мойка").uncheck();
  const oil = window.getByLabel(/^Масло 10W-40, /);
  await expect(oil).toHaveValue("3");
  await expect(window).toContainText(t("service.set_part_short", { need: "4", free: "3", unit: t("warehouse.unit_short_liter") }));
  await expect(box("Фильтр масляный")).toBeDisabled();
  expect(await violations(page)).toEqual([]);
  await press("service.add_set");
  await expect(window.getByRole("status")).toContainText("Замена масла, Замена фильтра");
  // What waits in the operation already is not offered a second time.
  await choice.selectOption({ label: "ТО-1" });
  await expect(box("Замена масла")).not.toBeChecked();
  await expect(box("Мойка")).toBeChecked();
  await page.keyboard.press("Escape");
  await expect(works).toHaveCount(2);
  await expect(works.first()).toContainText(t("service.of_set", { name: "ТО-1" }));
  await expect(works.first()).toContainText("Масло 10W-40");

  // The filter has come: the card reminds of it and takes it.
  const note = page.getByTestId("set-parts");
  await expect(note).toContainText("Фильтр масляный, 1");
  await receive(filter, 2);
  await note.getByRole("button", { name: t("service.set_parts_take"), exact: true }).click();
  await expect(box("Фильтр масляный")).toBeChecked();
  await window.getByRole("checkbox", { name: t("service.set_parts_issue"), exact: true }).check();
  expect(await violations(page)).toEqual([]);
  await press("service.set_parts_take");
  await expect(window).toHaveCount(0);
  await expect(works.nth(1)).toContainText("Фильтр масляный");
  await expect(works.nth(1)).toContainText(t("service.material_outstanding", { quantity: "1", unit: t("warehouse.unit_short_piece") }));

  // A new operation takes a set too; any of its works can be left out.
  await page.goto(`${s.base}/service/operations/new`);
  const toggle = page.getByRole("button", { name: "ТО-1", exact: true });
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("checkbox", { name: /^Замена масла/ })).toBeChecked();
  await toggle.click();
  await expect(page.getByRole("checkbox", { name: /^Замена масла/ })).not.toBeChecked();

  // The due maintenance is done by a set as well. The oil is in the open operation already.
  const listed = (await ok(page, "GET", `${c}/service/works`)).works as { id: string; name: string }[];
  await ok(page, "POST", `${c}/service/work-sets`, {
    name: "Тормоза",
    lines: ["Тормозная жидкость", "Мойка"].map((name) => ({ work_id: listed.find((w) => w.name === name)!.id, parts: [] })),
  });
  for (const [name, system] of [["Моторное масло", "engine_oil"], ["Жидкость", "brake_fluid"]]) {
    await ok(page, "POST", `${c}/service/vehicles/${s.vehicle}/maintenance`, {
      interval_days: 365,
      name,
      system_work: system,
      next_due_on: bangkokIso(-3, "00:00").slice(0, 10),
    });
  }
  await page.goto(`${s.base}/service?tab=work`);
  const due = (name: string) => page.getByTestId("due-row").filter({ hasText: name });
  await expect(due("Моторное масло").getByRole("link", { name: /№ 1/ })).toBeVisible();
  await due("Жидкость").getByRole("button").click();
  await window.getByRole("combobox", { name: t("service.work"), exact: true }).selectOption({ label: "Тормоза" });
  expect(await violations(page)).toEqual([]);
  await press("service.arrange");
  await expect(window).toHaveCount(0);
  await due("Жидкость").getByRole("link", { name: /№ 2/ }).click();
  await expect(works).toHaveCount(2);
  await expect(works.first()).toContainText(t("service.of_set", { name: "Тормоза" }));

  // The phone shows the catalog whole.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${s.base}/service?tab=catalog`);
  await expect(catalog.getByTestId("work-group").first()).toBeVisible();
  expect(await sideScroll(page)).toBe(0);
  await page.goto(`${s.base}/service?tab=catalog&list=sets`);
  await expect(sets).toContainText("ТО-1");
  expect(await sideScroll(page)).toBe(0);
  expect(await violations(page)).toEqual([]);
});
