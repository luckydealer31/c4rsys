import { expect, test, type Page } from "@playwright/test";

import { violations } from "../lib/a11y";
import { createCompany, ok, registerUser, uniqueEmail, waitForServer } from "../lib/api";
import { readDocuments } from "../lib/docker";
import { t } from "../lib/i18n";
import { sideScroll } from "../lib/mobile";

// ТЗ § 25.9.4, stage 5: a document is uploaded without saying what it is; the system tells the kind
// and offers what to do, and every action is begun by the employee and is done once.

const KEYS = [
  "title", "vin", "chassis_number", "plate", "last_name", "first_name", "birth_date", "person_document_number",
  "company_name", "tax_number", "registration_number", "number", "document_date", "total", "currency",
];
const known = (kind: string, values: Record<string, string> = {}) => ({
  ...Object.fromEntries(KEYS.map((k) => [k, ""])),
  kind,
  ...values,
});
const POLICY = {
  name: "ОСАГО", number: "ХХХ 0123456789", issued_by: "Страховщик", valid_from: "2026-05-01", valid_until: "2099-04-30", vin: "", plate: "",
};

async function put(page: Page, name: string) {
  await page.getByLabel(t("document_reading.files")).setInputFiles([
    { name, mimeType: "image/jpeg", buffer: await page.screenshot({ type: "jpeg", quality: 60 }) },
  ]);
  await page.getByRole("button", { name: t("document_reading.read"), exact: true }).click();
  await expect(page.getByText(t("document_reading.state_queued")).first()).toBeVisible();
}

test("a document is recognised and its actions are offered", async ({ page }) => {
  await waitForServer(page);
  await registerUser(page, uniqueEmail("any"), "Анна", "Петрова");
  const s = await createCompany(page);
  const c = `/c/${s.cmp}`;
  const name = ((await ok(page, "GET", `${c}/vehicles/${s.vehicle}`)).vehicle as { name: string }).name;

  // The way in stands beside the bell on every page of the company.
  await page.goto(`${s.base}/settings`);
  await page.getByRole("link", { name: t("inbox.title"), exact: true }).click();
  const card = page.getByTestId("upload-document");

  // The vehicle of the policy is not found: it is told, and the vehicle is chosen by hand.
  await put(page, "scan-1.jpg");
  await readDocuments({ any: known("insurance", { title: "Страховой полис ОСАГО", vin: "JTDBR32E720012345", number: "ХХХ 0123456789" }) });
  const policy = page.getByTestId("offer-insurance");
  await expect(policy).toContainText(t("inbox.blocked_needs_record"));
  await expect(page.getByTestId("offer-add_vehicle")).toBeVisible();
  expect(await violations(page)).toEqual([]);
  await policy.getByRole("button", { name: t("inbox.pick"), exact: true }).click();
  await policy.getByRole("searchbox").fill(name);
  await policy.getByRole("button", { name: t("search.title"), exact: true }).click();
  await policy.getByRole("button", { name }).first().click();
  await expect(policy).toContainText(t("inbox.by_chosen"));
  await readDocuments({ insurance: POLICY });
  await policy.getByRole("button", { name: t("document_reading.check"), exact: true }).click();
  await page.getByRole("button", { name: t("document_reading.apply"), exact: true }).click();
  await expect(policy).toContainText(t("inbox.state_done"));
  expect(JSON.stringify(await ok(page, "GET", `${c}/vehicles/${s.vehicle}`))).toContain(POLICY.number);
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await sideScroll(page)).toBeLessThanOrEqual(0);
  await page.setViewportSize({ width: 1280, height: 800 });
  // The record is taken, so a new vehicle is not offered beside it.
  await expect(page.getByTestId("offer-add_vehicle")).toHaveCount(0);
  await card.getByRole("button", { name: t("inbox.close"), exact: true }).click();
  await page.getByRole("dialog").getByRole("button", { name: t("inbox.close"), exact: true }).click();
  await expect(card).toHaveCount(0);

  // The kind was not told: the employee names it. A draft is made once.
  await put(page, "scan-2.jpg");
  await readDocuments({ any: known("other") });
  await expect(card).toContainText(t("inbox.nothing_other"));
  await card.getByLabel(t("inbox.kind")).selectOption("receipt");
  const draft = page.getByTestId("offer-expense_draft");
  await draft.getByRole("button", { name: t("inbox.do_expense_draft"), exact: true }).click();
  await expect(draft).toContainText(t("inbox.state_done"));
  expect(((await ok(page, "GET", `${c}/expense-drafts`)).drafts as unknown[]).length).toBe(1);
  await expect(draft.getByRole("button")).toHaveCount(0);

  // A paper of a person nobody knows leads to the form of a new card, with the file.
  await card.getByLabel(t("inbox.kind")).selectOption("person_paper");
  const person = page.getByTestId("offer-new_card");
  await person.getByRole("button", { name: t("inbox.do_new_card"), exact: true }).click();
  await expect(page).toHaveURL(/\/clients\/contact\/new\?paper=/);
  // What is begun waits in the list, and the number on the button tells of it.
  await page.getByRole("link", { name: t("inbox.title_count", { n: "1" }), exact: true }).click();
  await expect(person).toContainText(t("inbox.state_started"));
  expect(await violations(page)).toEqual([]);
});
