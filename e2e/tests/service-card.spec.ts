import { expect, test } from "@playwright/test";

import { violations } from "../lib/a11y";
import { bangkokIso, createCompany, ok, registerUser, uniqueEmail, waitForServer } from "../lib/api";
import { t } from "../lib/i18n";
import { sideScroll } from "../lib/mobile";

// Customer's decision of 25.12.2026: the card of a service operation says its next step at the
// top and leads through the service; the rare actions open in windows.
test("the card of a service operation leads through its steps", async ({ page, browser, baseURL }) => {
  await waitForServer(page);
  await registerUser(page, uniqueEmail("card"), "Анна", "Петрова");
  const s = await createCompany(page);
  const c = `/c/${s.cmp}`;
  await ok(page, "POST", `${c}/modules/service/connect`, { locations: [s.location] });
  const lift = ((await ok(page, "POST", `${c}/service/posts`, { location_id: s.location, name: "Подъёмник 1" })).post as { id: string }).id;
  for (const [name, price] of [["Замена масла", "500"], ["Диагностика ходовой", "800"]]) {
    await ok(page, "POST", `${c}/service/works`, { name, pricing: "fixed", price });
  }
  await ok(page, "POST", `${c}/counterparties`, { kind: "company", company_name: "Кузовной цех", contacts: [{ kind: "phone", value: "+66812340000" }] });

  await ok(page, "POST", `${c}/modules/warehouse/connect`, { locations: [s.location] });
  const context = ((await ok(page, "GET", `${c}/warehouse/storages`)).storages as { context_id: string }[])[0]!.context_id;
  const item = ((await ok(page, "POST", `${c}/warehouse/items`, { name: "Фильтр масляный", unit: "piece" })).item as { id: string }).id;
  const receipt = (
    await ok(page, "POST", `${c}/warehouse/receipts`, {
      source: "purchase",
      context_id: context,
      lines: [{ item_id: item, quantity: 1, unit_cost: "200", sale_price: "350" }],
    })
  ).receipt as { id: string; version: number };
  await ok(page, "POST", `${c}/warehouse/receipts/${receipt.id}/post`, { expected_version: receipt.version });

  const step = page.getByTestId("next-step");
  const says = (key: string, params: Record<string, string> = {}) => expect(step).toContainText(t(`service.next_${key}`, params));
  const next = (key: string) => step.getByRole("button", { name: t(key), exact: true }).click();
  const works = page.getByTestId("service-job");
  const window = page.getByRole("dialog");
  const press = (key: string) => window.getByRole("button", { name: t(key), exact: true }).click();
  const head = page.getByRole("heading", { level: 1 });

  // A planned vehicle is accepted in the strip itself; its client is in sight with the phone.
  const planned = (
    await ok(page, "POST", `${c}/service/operations`, {
      vehicle_card_id: s.vehicle,
      location_id: s.location,
      client_id: s.client,
      reason: "Стук справа",
      planned_start: bangkokIso(1, "10:00"),
      planned_end: bangkokIso(1, "12:00"),
    })
  ).operation as { id: string; order_id: string };
  await page.goto(`${s.base}/service/operations/${planned.id}`);
  await says("accept");
  await expect(page.getByTestId("service-facts")).toContainText("Петров");
  await expect(page.getByTestId("service-works")).toContainText("Стук справа");
  // The time of the visit is changed under its pencil.
  await page.getByRole("button", { name: t("service.change_plan"), exact: true }).click();
  await window.getByRole("combobox", { name: t("service.post"), exact: true }).selectOption(lift);
  await press("common.save");
  await expect(window).toHaveCount(0);
  await expect(page.getByTestId("service-facts")).toContainText("Подъёмник 1");
  await next("service.accept");
  await expect(head).toContainText(t("service.state_accepted"));
  // On the post of the changed plan, not on the one the card was opened with.
  await expect(page.getByTestId("service-facts")).toContainText("Подъёмник 1");

  // The works are added one after another in one window, faster than the card is read again.
  await says("add_job");
  await next("service.add_job");
  let slow = true;
  await page.route(`**/service/operations/${planned.id}`, async (route) => {
    if (slow) await new Promise((resolve) => setTimeout(resolve, 2000));
    await route.continue();
  });
  const work = window.getByRole("combobox", { name: t("service.work"), exact: true });
  for (const name of ["Замена масла", "Диагностика ходовой"]) {
    await work.selectOption({ label: `${name} · ${name === "Замена масла" ? 500 : 800} THB` });
    await press("service.add");
    await expect(window.getByRole("status")).toContainText(name);
  }
  await expect(window.getByRole("alert")).toHaveCount(0);
  slow = false;
  await page.keyboard.press("Escape");
  await expect(window).toHaveCount(0);
  await expect(works).toHaveCount(2);

  // One work after another: the strip opens the window of the work that is next.
  await says("start", { work: "Замена масла" });
  expect(await violations(page)).toEqual([]);
  await next("service.start");
  await press("service.start");
  await expect(head).toContainText(t("service.state_in_progress"));
  await says("complete", { work: "Замена масла" });
  // A part is issued to the work in a window and stands under it.
  await works.first().getByRole("button", { name: t("service.add_material"), exact: true }).click();
  await window.getByLabel(t("receipts.add_item")).fill("Фильтр");
  await window.getByRole("button", { name: "Фильтр масляный", exact: true }).click();
  await window.getByRole("checkbox").check();
  await press("service.issue_material");
  await expect(window).toHaveCount(0);
  await expect(works.first()).toContainText("Фильтр масляный");
  await next("service.complete");
  await window.getByLabel(t("service.odometer")).fill("42000");
  await press("service.complete");
  await expect(works.first()).toHaveAttribute("data-state", "done");
  await says("start", { work: "Диагностика ходовой" });

  // What is rarely done with a work is in its menu.
  await works.nth(1).getByRole("button", { name: `${t("cards.row_actions")}: Диагностика ходовой` }).click();
  await expect(page.getByRole("menuitem")).toHaveText(
    ["take", "assign", "change_price", "cancel_job"].map((key) => t(`service.${key}`)),
  );
  await page.getByRole("menuitem", { name: t("service.cancel_job"), exact: true }).click();
  await window.getByLabel(t("service.end_reason")).fill("Стук прошёл");
  await press("service.cancel_job");
  await expect(works.nth(1)).toHaveAttribute("data-state", "cancelled");

  // The vehicle goes to a contractor and back; the place is changed under its pencil.
  await page.getByRole("button", { name: t("service.to_contractor"), exact: true }).click();
  await window.getByRole("combobox", { name: t("service.contractor"), exact: true }).selectOption({ label: "Кузовной цех" });
  await press("service.hand_over");
  await expect(window).toHaveCount(0);
  await expect(page.getByRole("heading", { name: t("service.handovers"), exact: true })).toBeVisible();
  await page.getByRole("button", { name: t("service.mark_returned"), exact: true }).click();
  await expect(page.getByRole("button", { name: t("service.mark_returned"), exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: t("service.change_place"), exact: true }).click();
  await window.getByRole("combobox", { name: t("service.post"), exact: true }).selectOption("");
  await press("service.move");
  await expect(window).toHaveCount(0);
  await expect(page.getByTestId("service-facts")).toContainText(t("service.general_zone"));

  // The end of the service leads to the order; a service finished by mistake is opened again.
  await says("finish");
  await next("service.finish");
  await says("settle");
  await expect(step.getByRole("link", { name: t("service.open_order"), exact: true })).toHaveAttribute(
    "href",
    new RegExp(`/orders/${planned.order_id}$`),
  );
  await page.getByRole("button", { name: t("service.reopen"), exact: true }).click();
  await window.getByLabel(t("service.reopen_reason")).fill("Забыли фильтр");
  await press("service.reopen");
  await says("finish");
  await next("service.finish");
  await says("settle");

  // The work begun in the very minute of a quick intake is not «before the acceptance».
  const quick = (
    await ok(page, "POST", `${c}/service/intake`, {
      vehicle: { make_other: "Toyota", model_other: "Vios", plate: "กข 1234", odometer_unit: "km" },
      client_id: s.client,
      location_id: s.location,
      reason: "Плановое ТО",
      work_ids: [((await ok(page, "GET", `${c}/service/works`)).works as { id: string; name: string }[]).find((w) => w.name === "Замена масла")!.id],
    })
  ).operation as { id: string };
  await page.goto(`${s.base}/service/operations/${quick.id}`);
  await next("service.start");
  await press("service.start");
  await expect(head).toContainText(t("service.state_in_progress"));

  // Who only sees the service reads the step and has nothing to press.
  const own = await browser.newContext({ baseURL, locale: "ru-RU", timezoneId: "Asia/Bangkok", ignoreHTTPSErrors: true, viewport: { width: 390, height: 844 } });
  const seer = await own.newPage();
  await seer.goto("/");
  await registerUser(seer, uniqueEmail("card-seer"), "Олег", "Зритель");
  const me = (await ok(seer, "GET", "/me")).user as { public_id: string };
  const invitation = (
    await ok(page, "POST", `${c}/employees/invitations`, {
      target: me.public_id,
      position_name: "Диспетчер",
      rights: [{ type: "grant", permission: "service.view" }],
    })
  ).invitation as { id: string };
  await ok(seer, "POST", `/invitations/${invitation.id}/accept`);
  await seer.goto(`${s.base}/service/operations/${quick.id}`);
  await expect(seer.getByTestId("next-step")).toContainText(t("service.next_complete", { work: "Замена масла" }));
  await expect(seer.getByTestId("next-step").getByRole("button")).toHaveCount(0);
  await expect(seer.getByTestId("service-job").getByRole("button")).toHaveCount(0);
  expect(await sideScroll(seer)).toBe(0);
  await own.close();

  // A visit that is not needed is cancelled in a window, with its order when it is the only one.
  const spare = (
    await ok(page, "POST", `${c}/service/operations`, { vehicle_card_id: s.vehicle, location_id: s.location, client_id: s.client, reason: "Мойка" })
  ).operation as { id: string };
  await page.goto(`${s.base}/service/operations/${spare.id}`);
  await page.getByRole("button", { name: t("service.cancel"), exact: true }).click();
  await expect(window.getByRole("switch")).toBeChecked();
  await window.getByLabel(t("service.end_reason")).fill("Клиент передумал");
  await press("service.cancel");
  await expect(head).toContainText(t("service.state_cancelled"));
  await expect(window).toHaveCount(0);
  await expect(step).toHaveCount(0);
});
