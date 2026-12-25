import { expect, test } from "@playwright/test";

import { violations } from "../lib/a11y";
import { createCompany, ok, registerUser, uniqueEmail, waitForServer } from "../lib/api";
import { t } from "../lib/i18n";
import { sideScroll } from "../lib/mobile";

// Customer's decision of 25.12.2026: what suits a model of vehicles is written once, and the card
// of an operation shows it with what there is in the warehouse.
test("what suits a model is seen and taken in the card of an operation", async ({ page }) => {
  await waitForServer(page);
  await registerUser(page, uniqueEmail("fit"), "Анна", "Петрова");
  const s = await createCompany(page);
  const c = `/c/${s.cmp}`;
  await ok(page, "POST", `${c}/modules/service/connect`, { locations: [s.location] });
  await ok(page, "POST", `${c}/modules/warehouse/connect`, { locations: [s.location] });
  const works: string[] = [];
  for (const [name, system] of [["Замена масла", "engine_oil"], ["Мойка", null]]) {
    const made = await ok(page, "POST", `${c}/service/works`, { name, system_work: system, pricing: "fixed", price: "500" });
    works.push((made.work as { id: string }).id);
  }
  const context = ((await ok(page, "GET", `${c}/warehouse/storages`)).storages as { context_id: string }[])[0]!.context_id;
  const item = async (name: string, unit: string, quantity: string | number) => {
    const id = ((await ok(page, "POST", `${c}/warehouse/items`, { name, unit })).item as { id: string }).id;
    if (!quantity) return id;
    const receipt = (
      await ok(page, "POST", `${c}/warehouse/receipts`, {
        source: "purchase",
        context_id: context,
        lines: [{ item_id: id, quantity, unit_cost: "200", sale_price: "350" }],
      })
    ).receipt as { id: string; version: number };
    await ok(page, "POST", `${c}/warehouse/receipts/${receipt.id}/post`, { expected_version: receipt.version });
    return id;
  };
  const oil = await item("Масло Honda 10W-30", "liter", "12");
  const motul = await item("Масло Motul 10W-40", "liter", "4");
  await item("Фильтр масляный HF204", "piece", 3);
  await item("Колодки передние", "piece", 0);
  const scooter = async (model: string, plate: string) =>
    (
      (await ok(page, "POST", `${c}/vehicles`, {
        name: `Honda ${model}`,
        location_id: s.location,
        odometer_unit: "km",
        vehicle_type: "motorcycle",
        make_other: "Honda",
        model_other: model,
        year: 2022,
        plate_number: plate,
      })).vehicle as { id: string }
    ).id;
  const first = await scooter("Click 125", "1กข 101");
  await scooter("Click 125", "1กข 102");
  const operation = async (vehicle: string) =>
    (
      (await ok(page, "POST", `${c}/service/operations`, {
        vehicle_card_id: vehicle,
        location_id: s.location,
        client_id: s.client,
        reason: "Плановое ТО",
        work_ids: works,
      })).operation as { id: string }
    ).id;

  /** The work of the change of the oil is given an item without the reference. */
  const give = async (id: string, part: string, quantity: string) => {
    const op = (await ok(page, "GET", `${c}/service/operations/${id}`)).operation as { version: number; jobs: { id: string }[] };
    await ok(page, "POST", `${c}/service/operations/${id}/parts`, {
      expected_version: op.version,
      context_id: context,
      issue: false,
      parts: [{ job_id: op.jobs[0]!.id, item_id: part, quantity }],
    });
  };

  const window = page.getByRole("dialog");
  const press = (name: string) => window.getByRole("button", { name, exact: true }).click();
  const card = page.getByTestId("fit-card");
  const line = (key: string) => window.getByRole("group", { name: t(key), exact: true });

  // The models of the own vehicles are offered; the usual things stand ready.
  await page.goto(`${s.base}/service?tab=catalog`);
  await page.getByTestId("sub-bar").getByRole("button", { name: t("service.list_fits"), exact: true }).click();
  await expect(page).toHaveURL(/tab=catalog&list=fits/);
  await expect(page.getByText(t("fit.hint"))).toBeVisible();
  await page.getByTestId("fit-without").getByRole("button", { name: /Honda Click 125/ }).click();
  await expect(window.getByLabel(t("vehicles.make"), { exact: true })).toHaveValue("Honda");
  const save = window.getByRole("button", { name: t("common.save"), exact: true });
  await expect(save).toBeDisabled();
  for (const [kind, note, part, quantity] of [
    ["fit.kind_engine_oil", "10W-30, 0,8 л", "Масло Honda 10W-30", "0,8"],
    ["fit.kind_oil_filter", "", "Фильтр масляный HF204", "1"],
    ["fit.kind_brake_pads_front", "", "Колодки передние", "1"],
    ["fit.kind_tyre_pressure", "перёд 2,0, зад 2,25 бар", "", ""],
  ] as const) {
    if (note) await line(kind).getByLabel(`${t(kind)}: ${t("fit.note")}`, { exact: true }).fill(note);
    if (!part) continue;
    await line(kind).getByRole("button", { name: `${t("fit.add_item")}: ${t(kind)}`, exact: true }).click();
    await line(kind).getByLabel(t("receipts.add_item")).fill(part);
    await line(kind).getByRole("button", { name: part, exact: true }).click();
    await line(kind).getByLabel(new RegExp(`^${part}, `)).fill(quantity);
  }
  expect(await violations(page)).toEqual([]);
  await save.click();
  await expect(window).toHaveCount(0);
  const fits = page.getByTestId("fits");
  await expect(fits.getByTestId("fit")).toHaveCount(1);
  await expect(fits).toContainText(`${t("fit.kind_engine_oil")}: 10W-30, 0,8 л — Масло Honda 10W-30, 0.8`);
  // An empty line was not kept, and the model is not offered any more.
  await expect(fits).not.toContainText(t("fit.kind_air_filter"));
  await expect(page.getByTestId("fit-without")).toHaveCount(0);

  // The search looks into everything written: which models take this filter.
  const search = page.getByRole("searchbox", { name: t("search.section_placeholder"), exact: true });
  await search.fill("hf204");
  await search.press("Enter");
  await expect(fits.getByTestId("fit")).toHaveCount(1);
  await search.fill("yamaha");
  await search.press("Enter");
  await expect(page.getByText(t("rentals.none_found"))).toBeVisible();

  // The card of the operation: what is about its works first, the rest is folded.
  const own = await operation(first);
  await page.goto(`${s.base}/service/operations/${own}`);
  await expect(card.getByRole("heading")).toHaveText(`${t("fit.title")}: Honda Click 125`);
  await expect(card).toContainText("10W-30, 0,8 л");
  await expect(card).toContainText(t("service.set_part_free", { free: "12", unit: t("warehouse.unit_short_liter") }));
  const rest = card.getByText(t("fit.rest", { n: "2" }));
  await expect(card.getByText("Колодки передние")).toBeHidden();
  await rest.click();
  await expect(card.getByText(t("fit.none"))).toBeVisible();
  await expect(card).toContainText("перёд 2,0, зад 2,25 бар");
  expect(await violations(page)).toEqual([]);

  // The oil is ticked for the change of the oil; the filter is added by hand.
  await card.getByRole("button", { name: t("service.set_parts_take"), exact: true }).click();
  const box = (name: RegExp) => window.getByRole("checkbox", { name });
  await expect(box(/Масло Honda/)).toBeChecked();
  await expect(window.getByLabel(/^Масло Honda 10W-30, /)).toHaveValue("0.8");
  await expect(box(/Фильтр масляный/)).not.toBeChecked();
  await expect(box(/Колодки/)).toBeDisabled();
  await box(/Фильтр масляный/).check();
  await expect(window.getByLabel(t("fit.for_work")).first()).toHaveValue(/.+/);
  expect(await violations(page)).toEqual([]);
  await press(t("service.set_parts_take"));
  await expect(window).toHaveCount(0);
  const jobs = page.getByTestId("service-job");
  await expect(jobs.first()).toContainText("Масло Honda 10W-30");
  await expect(jobs.first()).toContainText("Фильтр масляный HF204");
  await expect(jobs.nth(1)).not.toContainText("Фильтр масляный HF204");
  await expect(card).toContainText(t("service.set_part_free", { free: "11.2", unit: t("warehouse.unit_short_liter") }));
  // What was taken is not ticked a second time.
  await card.getByRole("button", { name: t("service.set_parts_take"), exact: true }).click();
  await expect(window.getByText(t("fit.here"))).toHaveCount(2);
  await expect(box(/Масло Honda/)).not.toBeChecked();
  await page.keyboard.press("Escape");

  // An item the reference does not have yet is remembered for the model, in the line of the oil.
  await give(own, motul, "0.8");
  await page.reload();
  const remember = page.getByTestId("fit-remember");
  await expect(remember).toContainText("Масло Motul 10W-40, 0.8");
  await remember.getByRole("button", { name: t("fit.remember"), exact: true }).click();
  await expect(line("fit.kind_engine_oil").getByLabel(/^Масло Honda 10W-30, /)).toHaveValue("0.8");
  await expect(line("fit.kind_engine_oil").getByLabel(/^Масло Motul 10W-40, /)).toHaveValue("0.8");
  await save.click();
  await expect(window).toHaveCount(0);
  await expect(remember).toHaveCount(0);
  await expect(card).toContainText("Масло Motul 10W-40, 0.8");

  // Another model has nothing yet: it is written from what the work was given.
  const id = await operation(await scooter("Wave 110", "1กข 103"));
  await give(id, oil, "0.7");
  await page.goto(`${s.base}/service/operations/${id}`);
  await expect(card).toContainText(t("fit.not_written"));
  await card.getByRole("button", { name: t("fit.write"), exact: true }).click();
  await expect(line("fit.kind_engine_oil").getByLabel(/^Масло Honda 10W-30, /)).toHaveValue("0.7");
  await save.click();
  await expect(window).toHaveCount(0);
  await expect(card).toContainText("Масло Honda 10W-30, 0.7");
  await expect(card).not.toContainText(t("fit.not_written"));

  // Without a make and a model there is nothing to look by.
  await page.goto(`${s.base}/service/operations/${await operation(s.vehicle)}`);
  await expect(card).toContainText(t("fit.no_model"));

  // The phone shows both whole.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${s.base}/service/operations/${id}`);
  await expect(card).toContainText("Масло Honda 10W-30, 0.7");
  expect(await sideScroll(page)).toBe(0);
  await page.goto(`${s.base}/service?tab=catalog&list=fits`);
  await expect(fits.getByTestId("fit")).toHaveCount(2);
  expect(await sideScroll(page)).toBe(0);
  expect(await violations(page)).toEqual([]);

  // An archived entry is not shown in the operations any more and can come back.
  await fits.getByRole("button", { name: `${t("common.edit")}: Honda Wave 110`, exact: true }).click();
  await press(t("service.archive"));
  await expect(window).toHaveCount(0);
  await expect(fits.getByText(t("tariffs.archived"))).toBeVisible();
  await page.goto(`${s.base}/service/operations/${id}`);
  await expect(card).toContainText(t("fit.not_written"));
});
