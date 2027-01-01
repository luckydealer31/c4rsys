import { expect, test, type Page } from "@playwright/test";

import { violations } from "../lib/a11y";
import { createCompany, ok, registerUser, uniqueEmail, waitForServer } from "../lib/api";
import { readDocuments } from "../lib/docker";
import { t } from "../lib/i18n";
import { sideScroll } from "../lib/mobile";

// ТЗ § 25.9.4, stage 4: a work order of a contractor becomes works and parts only by the choice
// of the employee; a slip of a bank transfer changes no money until the employee records it.

const ORDER = {
  document_name: "Заказ-наряд",
  service_name: "Кузовной цех",
  service_tax_number: "",
  number: "ЗН-15",
  vin: "",
  plate: "",
  recommendations: "Заменить тормозную жидкость",
  warranty: "",
  next_service_name: "",
  document_date: "2026-05-06",
  next_service_on: "",
  odometer: "",
  odometer_unit: "",
  next_service_odometer: "",
  discount: "",
  tax: "",
  total: "4100",
  currency: "THB",
  works: [
    { name: "Замена масла", quantity: "1", total: "600" },
    { name: "Развал-схождение", quantity: "1", total: "1500" },
  ],
  parts: [{ name: "Масло 5W30", article: "OIL-1", quantity: "4", unit: "л", unit_cost: "500", total: "2000" }],
};

const picture = async (page: Page, name: string) => ({
  name,
  mimeType: "image/jpeg",
  buffer: await page.screenshot({ type: "jpeg", quality: 60 }),
});

test("a work order of a contractor is taken into its record", async ({ page }) => {
  await waitForServer(page);
  await registerUser(page, uniqueEmail("order"), "Анна", "Петрова");
  const s = await createCompany(page);
  const c = `/c/${s.cmp}`;
  await ok(page, "POST", `${c}/modules/service/connect`, { locations: [s.location] });
  const work = (await ok(page, "POST", `${c}/service/works`, { name: "Замена масла", pricing: "fixed", price: "500" })).work as { id: string };
  const garage = (
    await ok(page, "POST", `${c}/counterparties`, { kind: "company", company_name: "Кузовной цех", contacts: [{ kind: "phone", value: "+66812340000" }] })
  ).counterparty as { id: string };
  const op = (
    await ok(page, "POST", `${c}/service/operations`, { vehicle_card_id: s.vehicle, client_id: s.client, counterparty_id: garage.id, reason: "ТО", work_ids: [work.id] })
  ).operation as { id: string };

  await page.goto(`${s.base}/service/operations/${op.id}`);
  const reader = page.getByTestId("document-reader");
  await page.getByRole("button", { name: t("document_reading.add_service_order"), exact: true }).click();
  await page.getByLabel(t("document_reading.files")).setInputFiles([await picture(page, "order.jpg")]);
  await page.getByRole("button", { name: t("document_reading.read"), exact: true }).click();
  await expect(reader.getByText(t("document_reading.state_queued"))).toBeVisible();
  await readDocuments({ service_order: ORDER });
  await reader.getByRole("button", { name: t("document_reading.check"), exact: true }).click();

  const save = page.getByRole("button", { name: t("document_reading.apply"), exact: true });
  await expect(page.getByTestId("reading-notes")).toContainText("Заменить тормозную жидкость");
  // The work planned already is found; the unknown one is not chosen by itself.
  const works = page.getByRole("checkbox", { name: new RegExp(t("document_reading.group_work")) });
  await expect(works.nth(0)).toBeChecked();
  await expect(works.nth(1)).not.toBeChecked();
  expect(await violations(page)).toEqual([]);
  await works.nth(1).check();
  await page.getByTestId("read-work_2.work").getByRole("combobox").selectOption("new");
  await save.click();
  await expect(save).toHaveCount(0);

  const jobs = ((await ok(page, "GET", `${c}/service/operations/${op.id}`)).operation as { jobs: { state: string; contractor_cost: string }[] }).jobs;
  expect(jobs.map((job) => Number(job.contractor_cost)).sort((a, b) => a - b)).toEqual([600, 1500]);
  expect(new Set(jobs.map((job) => job.state))).toEqual(new Set(["planned"]));
  await expect(page.getByText("Развал-схождение").first()).toBeVisible();
});

test("a slip of a bank transfer waits until the money is recorded", async ({ page }) => {
  await waitForServer(page);
  await registerUser(page, uniqueEmail("slip"), "Анна", "Петрова");
  const s = await createCompany(page);
  const c = `/c/${s.cmp}`;
  await ok(page, "POST", `${c}/cash-accounts`, { name: "Счёт в банке", type: "bank", currency: "THB" });
  // Nothing is sent from the stand, so the picture is kept unread; what a service would have read
  // is put into the answer of the server.
  await page.route("**/bank-transfers", async (route) => {
    if (route.request().method() !== "GET") return route.continue();
    const answer = await route.fetch();
    const body = (await answer.json()) as { transfers: Record<string, unknown>[] };
    const read = {
      operation: "Перевод", bank: "Банк Пример", sender: "ИВАН П.", receiver: "C4R", amount: "2000", currency: "THB",
      paid_on: "2026-05-06", paid_at: "14:05", operation_id: "20260506ABC123", shown_status: "Успешно",
    };
    await route.fulfill({ response: answer, json: { transfers: body.transfers.map((one) => ({ ...one, ...read })) } });
  });
  const money = async () => ((await ok(page, "GET", `${c}/payments`)).payments as { amount: string }[]).map((p) => Number(p.amount));

  await page.goto(`${s.base}/finance`);
  await page.getByRole("button", { name: t("bank_transfers.title"), exact: true }).click();
  const slip = await picture(page, "slip.jpg");
  const file = page.getByLabel(t("bank_transfers.add"), { exact: true });
  await file.setInputFiles([slip]);
  await expect(page.getByText(t("bank_transfers.unread"))).toBeVisible();
  const card = page.getByTestId("bank-transfer");
  await expect(card).toHaveCount(1);
  await expect(card).toContainText("20260506ABC123");
  await expect(card).toContainText(t("bank_transfers.status_proves_nothing"));
  expect(await money()).toEqual([]);
  // The same picture once more makes no second transfer.
  await file.setInputFiles([slip]);
  await expect(page.getByText(t("bank_transfers.same_waiting"))).toBeVisible();
  await expect(card).toHaveCount(1);
  expect(await violations(page)).toEqual([]);

  // The waiting slip fits a phone. The width is brought back before the form is opened: on a
  // phone a form is a page, in a browser a window (customer's decision of 01.01.2027).
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(card).toHaveCount(1);
  expect(await sideScroll(page)).toBeLessThanOrEqual(0);
  await page.setViewportSize({ width: 1280, height: 720 });
  await card.getByRole("button", { name: t("bank_transfers.other"), exact: true }).click();
  await expect(card.getByLabel(t("payments.amount", { currency: "THB" }))).toHaveValue("2000");
  await expect(card.getByLabel(t("money.note"))).toHaveValue(/20260506ABC123/);
  await card.getByLabel(t("money.article")).selectOption({ index: 1 });
  expect(await violations(page)).toEqual([]);
  await card.getByRole("button", { name: t("money.submit_in"), exact: true }).click();
  await expect(card).toHaveCount(0);
  expect(await money()).toEqual([2000]);
});
