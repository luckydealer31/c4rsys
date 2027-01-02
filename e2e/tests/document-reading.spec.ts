import { expect, test, type Page } from "@playwright/test";

import { violations } from "../lib/a11y";
import { createCompany, ok, registerUser, uniqueEmail, waitForServer } from "../lib/api";
import { readDocuments } from "../lib/docker";
import { t } from "../lib/i18n";

// ТЗ § 25.9.4, stage 3: documents are put into the queue from a card that exists already, and
// what was read is written only after the employee has checked it.

const POLICY = {
  name: "ОСАГО",
  number: "ХХХ 0123456789",
  issued_by: "Страховщик",
  valid_from: "2026-05-01",
  valid_until: "2099-04-30",
  vin: "",
  plate: "",
};
const NOBODY = Object.fromEntries(
  [
    "party_kind", "id_type", "mrz", "country", "license_country", "birth_date", "issued_on", "expires_on",
    "license_issued_on", "license_expires_on", "role", "last_name", "first_name", "middle_name", "phone", "email",
    "number", "issued_by", "license_number", "license_issued_by", "license_categories", "address", "company_name",
    "legal_form", "registration_number", "tax_number", "director_name",
  ].map((key) => [key, ""]),
);
const HOLDER = {
  ...NOBODY,
  party_kind: "person",
  last_name: "Петров",
  first_name: "Иван",
  middle_name: "Сергеевич",
  birth_date: "1990-02-03",
  license_number: "99 11 223344",
  license_country: "RU",
  license_issued_on: "2020-05-06",
  license_expires_on: "2099-05-06",
  license_issued_by: "ГИБДД 7701",
  license_categories: "B, C",
};
const LICENCE = { document_kind: "driver_license", parties: [HOLDER] };
const CONTRACT = {
  document_kind: "other",
  parties: [
    { ...HOLDER, role: "Продавец", last_name: "Орлов", license_number: "" },
    { ...HOLDER, role: "Покупатель", last_name: "Белов", birth_date: "1985-06-07", address: "Пермь, Вымышленная 8" },
  ],
};

/** A real JPEG: the pages of one document are drawn again before they are joined. */
async function photo(page: Page, name: string) {
  return { name, mimeType: "image/jpeg", buffer: await page.screenshot({ type: "jpeg", quality: 60 }) };
}

test("documents are read in the queue and written after a check", async ({ page }) => {
  await waitForServer(page);
  await registerUser(page, uniqueEmail("reader"), "Анна", "Петрова");
  const s = await createCompany(page);
  const reader = page.getByTestId("document-reader");
  const add = page.getByRole("button", { name: t("document_reading.add"), exact: true });
  const files = page.getByLabel(t("document_reading.files"));
  const read = page.getByRole("button", { name: t("document_reading.read"), exact: true });
  const save = page.getByRole("button", { name: t("document_reading.apply"), exact: true });

  // Two policies at once, each a document of its own.
  await page.goto(`${s.base}/vehicles/${s.vehicle}?tab=settings&part=documents`);
  // A document is added by the button in the line of the tabs: by hand or from a file.
  await page.getByRole("button", { name: t("vehicles.document_add"), exact: true }).click();
  await page.getByRole("button", { name: t("vehicles.document_way_file"), exact: true }).click();
  await page.getByRole("combobox", { name: t("document_reading.task") }).selectOption("insurance");
  const first = await photo(page, "policy-1.jpg");
  await files.setInputFiles([first, { ...first, name: "policy-2.jpg", buffer: Buffer.concat([first.buffer, Buffer.from("2")]) }]);
  await page.getByLabel(t("document_reading.separate")).check();
  expect(await violations(page)).toEqual([]);
  await read.click();
  await expect(reader.getByText(t("document_reading.state_queued"))).toHaveCount(2);

  // The page need not wait: the documents are there after it is opened again.
  await page.goto(`${s.base}/vehicles`);
  await readDocuments({ insurance: POLICY });
  await page.goto(`${s.base}/vehicles/${s.vehicle}?tab=settings&part=documents`);
  await expect(reader.getByText(t("document_reading.state_ready"))).toHaveCount(2);
  await reader.getByRole("button", { name: t("document_reading.check") }).first().click();
  const name = page.getByRole("textbox", { name: t("vehicles.document_name"), exact: true });
  await expect(name).toHaveValue("ОСАГО");
  await expect(page.locator(".file-preview-image")).toBeVisible();
  expect(await violations(page)).toEqual([]);
  await name.fill("Полис ОСАГО");
  await expect(page.getByTestId("read-policy.name").locator(".badge")).toHaveText(t("document_reading.status_edited"));
  await save.click();
  await expect(page.locator("table").getByText("Полис ОСАГО")).toBeVisible();

  // The second is the same policy: it is told and not chosen; it is dropped.
  await expect(reader.getByRole("listitem")).toHaveCount(1);
  await reader.getByRole("button", { name: t("document_reading.check") }).click();
  await expect(page.getByTestId("reading-warnings")).toContainText(t("document_reading.warning_document_known", { value: POLICY.number }));
  await expect(save).toBeDisabled();
  await page.keyboard.press("Escape");
  await reader.getByRole("button", { name: `${t("document_reading.drop")}: policy-2.jpg` }).click();
  await expect(reader.getByRole("listitem")).toHaveCount(0);

  // Both sides of a licence as one document of a client.
  await page.goto(`${s.base}/clients/${s.client}`);
  await add.click();
  await files.setInputFiles([await photo(page, "front.jpg"), await photo(page, "back.jpg")]);
  await expect(page.getByLabel(t("document_reading.one_document"))).toBeChecked();
  await read.click();
  await expect(reader.getByRole("listitem")).toHaveCount(1);
  await readDocuments({ party: LICENCE });
  await reader.getByRole("button", { name: t("document_reading.check") }).click();
  // What the card says already is only named; what it lacks is chosen.
  await expect(page.getByTestId("read-card.middle_name").getByRole("checkbox")).toBeChecked();
  await expect(page.getByTestId("read-card.last_name")).toHaveCount(0);
  await expect(page.getByRole("checkbox", { name: t("document_reading.group_driver_license") })).toBeChecked();
  await expect(page.locator(".file-preview-pages canvas")).toHaveCount(2);
  expect(await violations(page)).toEqual([]);
  await page.getByRole("checkbox", { name: t("document_reading.keep_copy") }).check();
  await save.click();
  await expect(page.getByText(/99 11 223344/)).toBeVisible();
  const card = (await ok(page, "GET", `${s.base}/clients/${s.client}`)).client as Record<string, unknown>;
  expect(card).toMatchObject({ middle_name: "Сергеевич", birth_date: "1990-02-03" });
  expect(card.papers).toHaveLength(1);

  // A contract names two, neither of them as the card: the employee chooses, and the file is not
  // kept without a word (customer's decision of 29.12.2026).
  await add.click();
  const sent = page.waitForResponse((r) => r.url().includes("/api/files?purpose=party_paper") && r.status() === 201);
  await files.setInputFiles([await photo(page, "contract.jpg")]);
  await read.click();
  const file = ((await (await sent).json()) as { file: { id: string } }).file.id;
  await expect(reader.getByRole("listitem")).toHaveCount(1);
  await readDocuments({ party: CONTRACT });
  await reader.getByRole("button", { name: t("document_reading.check") }).click();
  const whose = page.getByTestId("reading-variants");
  await expect(whose.getByRole("radio")).toHaveCount(2);
  await expect(whose.getByRole("radio", { checked: true })).toHaveCount(0);
  await expect(page.getByTestId("read-card.registration_address")).toHaveCount(0);
  await expect(save).toBeDisabled();
  await whose.getByRole("radio", { name: /Белов/ }).check();
  const address = page.getByTestId("read-card.registration_address");
  await expect(address.getByRole("textbox")).toHaveValue("Пермь, Вымышленная 8");
  expect(await violations(page)).toEqual([]);
  await address.getByRole("checkbox").check();
  await expect(page.getByRole("checkbox", { name: t("document_reading.keep_copy") })).not.toBeChecked();
  await save.click();
  await expect(reader.getByRole("listitem")).toHaveCount(0);
  const after = (await ok(page, "GET", `${s.base}/clients/${s.client}`)).client as Record<string, unknown>;
  expect(after.registration_address).toBe("Пермь, Вымышленная 8");
  expect(after.papers).toHaveLength(1);
  expect((await page.request.get(`/api/files/${file}`)).ok()).toBe(false);
});
