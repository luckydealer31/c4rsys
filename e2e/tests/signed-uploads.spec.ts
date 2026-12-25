import { readFile } from "node:fs/promises";

import { expect, test, type Page } from "@playwright/test";

import { createCompany, ok, registerUser, uniqueEmail, waitForServer } from "../lib/api";
import { forgetSignedPdf, mailCode, mailUrl } from "../lib/docker";
import { t } from "../lib/i18n";

/** A photo of one pixel: a file that cannot take in the signing record. */
const PNG =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

async function upload(page: Page, base64: string, name: string, type: string): Promise<string> {
  return page.evaluate(
    async ([data, fileName, contentType]) => {
      const token = document.cookie.match(/csrftoken=([^;]+)/)?.[1] ?? "";
      const bytes = Uint8Array.from(atob(data!), (x) => x.charCodeAt(0));
      const body = new FormData();
      body.append("file", new File([bytes], fileName!, { type: contentType! }));
      const answer = await fetch("/api/files?purpose=company_document", {
        method: "POST",
        headers: { "X-CSRFToken": token, "Idempotency-Key": crypto.randomUUID() },
        body,
      });
      return ((await answer.json()) as { file: { id: string } }).file.id;
    },
    [base64, name, type],
  );
}

// Customer's decision П-8 of 24.12.2026: an uploaded PDF takes in the signing record; a photo, DOCX
// or XLSX gets the record as a file of its own, with the fingerprint of the signed file.
test("signed uploads get the signing record inside or beside", async ({ page, browser }) => {
  await waitForServer(page);
  await registerUser(page, uniqueEmail("uploads"), "Анна", "Петрова");
  const s = await createCompany(page);
  const kinds = (await ok(page, "GET", `/c/${s.cmp}/document-kinds`)).kinds as { id: string }[];
  const card = page.locator(".card").filter({ has: page.getByRole("heading", { name: t("documents.signed_pdf"), exact: true }) });
  const context = await browser.newContext({ locale: "ru-RU" });
  const his = await context.newPage();

  /** Uploads a document, and a new client signs it by the personal link; the client's address. */
  async function signed(file: string, name: string, type: string): Promise<string> {
    const client = uniqueEmail("uploadclient");
    const person = (await ok(page, "POST", `/c/${s.cmp}/clients`, {
      kind: "person",
      last_name: "Иванов",
      first_name: "Иван",
      contacts: [{ kind: "email", value: client }],
    })).client as { id: string };
    const made = (await ok(page, "POST", `/c/${s.cmp}/documents`, {
      title: name,
      kind_id: kinds[0]!.id,
      file_id: await upload(page, file, name, type),
      file_name: name,
      links: [{ object_type: "client", object_id: person.id }],
    })).document as { id: string; version: number };
    const base = `/c/${s.cmp}/documents/${made.id}`;
    await ok(page, "POST", `${base}/signing`, { expected_version: made.version, signers: [{ role: "client", id: person.id }] });
    const signer = ((await ok(page, "GET", `${base}/signing`)).signing as { signers: { id: string }[] }).signers[0]!;
    await ok(page, "POST", `${base}/signers/${signer.id}/invite`, { email: client });
    await his.goto(await mailUrl(client, "sign"));
    await his.getByRole("button", { name: t("documents.get_code"), exact: true }).click();
    await his.getByLabel(t("documents.code")).fill(await mailCode(client));
    await his.getByRole("button", { name: t("documents.sign"), exact: true }).click();
    await expect(his.getByText(t("documents.link_answer_signed"))).toBeVisible();
    await page.goto(`${s.base}/documents/${made.id}`);
    return client;
  }

  // A photo: the record is a file of its own, the letter gives both files.
  const client = await signed(PNG, "photo.png", "image/png");
  await expect(card).toContainText(t("documents.signed_pdf_ready_separate"));
  const check = card.getByLabel(t("documents.signed_pdf_check"));
  await check.setInputFiles({ name: "photo.png", mimeType: "image/png", buffer: Buffer.from(PNG, "base64") });
  await expect(card.getByRole("status")).toHaveText(t("documents.signed_pdf_original", { version: 1 }));
  await his.goto(await mailUrl(client, "signed"));
  await expect(his.getByText(t("documents.pdf_link_page_separate"))).toBeVisible();
  const record = his.waitForEvent("download");
  await his.getByRole("link", { name: t("documents.signed_pdf_record_download"), exact: true }).click();
  expect((await record).suggestedFilename()).toMatch(/^\d+-v1-signing-record\.pdf$/);
  const waiting = his.waitForEvent("download");
  await his.getByRole("link", { name: t("documents.signed_pdf_original_download"), exact: true }).click();
  const original = await waiting;
  expect(original.suggestedFilename()).toBe("photo.png");
  expect((await readFile(await original.path())).toString("base64")).toBe(PNG);

  // A PDF: the pages of the document, then the record. The browser itself makes the document.
  const own = Buffer.from(await his.pdf());
  await signed(own.toString("base64"), "contract.pdf", "application/pdf");
  await expect(card).toContainText(t("documents.signed_pdf_ready"));
  const whole = page.waitForEvent("download");
  await card.getByRole("link", { name: t("documents.signed_pdf_download"), exact: true }).click();
  const content = await readFile(await (await whole).path());
  expect(content.subarray(0, own.length).equals(own)).toBe(true);

  // Customer's decision П-9: anybody checks the file, without an account.
  await his.goto("/");
  await his.getByRole("link", { name: t("documents.check_link"), exact: true }).click();
  await expect(his.getByRole("heading", { name: t("documents.check_title"), exact: true })).toBeVisible();
  const give = (buffer: Buffer) => his.getByLabel(t("documents.check_file")).setInputFiles({ name: "x.pdf", mimeType: "application/pdf", buffer });
  const verdict = his.getByRole("status");
  await give(content);
  await expect(verdict).toContainText(t("documents.check_same"));
  await expect(verdict).toContainText("Тест Аренда");
  await his.setViewportSize({ width: 390, height: 844 });
  await give(Buffer.concat([content, Buffer.from("\n% added")]));
  await expect(verdict).toHaveText(t("documents.check_changed"));
  await give(own);
  await expect(verdict).toHaveText(t("documents.check_original"));
  await give(Buffer.from("%PDF-1.4\n%%EOF"));
  await expect(verdict).toHaveText(t("documents.check_not_sealed"));
  // An employee signed in opens the same page.
  await page.goto("/check");
  await expect(page.getByRole("heading", { name: t("documents.check_title"), exact: true })).toBeVisible();
  await context.close();
});

// Customer's decision П-10 of 24.12.2026: a document signed before gets the file by a button.
test("a document signed before gets its PDF by the button", async ({ page }) => {
  await waitForServer(page);
  await registerUser(page, uniqueEmail("before"), "Анна", "Петрова");
  const s = await createCompany(page);
  const person = (await ok(page, "POST", `/c/${s.cmp}/clients`, {
    kind: "person",
    last_name: "Иванов",
    first_name: "Иван",
    contacts: [{ kind: "phone", value: "+66812345678" }],
  })).client as { id: string };
  const kinds = (await ok(page, "GET", `/c/${s.cmp}/document-kinds`)).kinds as { id: string }[];
  const made = (await ok(page, "POST", `/c/${s.cmp}/documents`, {
    title: "Прежний договор",
    kind_id: kinds[0]!.id,
    file_id: await upload(page, PNG, "photo.png", "image/png"),
    file_name: "photo.png",
    links: [{ object_type: "client", object_id: person.id }],
  })).document as { id: string };
  const base = `/c/${s.cmp}/documents/${made.id}`;
  // The language of the record: that of the one who sends, until the company sets its own; it is
  // changed when sending (customer's decisions of 25.12.2026).
  const language = page.getByLabel(t("documents.record_language"));
  await page.goto(`${s.base}/documents/${made.id}`);
  await expect(language).toHaveValue("ru");
  await page.goto(`${s.base}/documents/templates?tab=signing`);
  await expect(language).toHaveValue("");
  const saved = page.waitForResponse((x) => x.request().method() === "POST" && x.url().endsWith("/signing-setting"));
  await language.selectOption("th");
  expect((await saved).status()).toBe(200);
  await expect(language).toHaveValue("th");
  await page.goto(`${s.base}/documents/${made.id}`);
  await expect(language).toHaveValue("th");
  await language.selectOption("en");
  const signing = page.locator(".card").filter({ has: page.getByRole("heading", { name: t("documents.signing"), exact: true }) });
  await signing.getByRole("checkbox", { name: /Иван/ }).check();
  const request = page.waitForRequest((x) => x.method() === "POST" && x.url().endsWith("/signing"));
  const answer = page.waitForResponse((x) => x.request().method() === "POST" && x.url().endsWith("/signing"));
  await signing.getByRole("button", { name: t("documents.send_button"), exact: true }).click();
  expect(((await request).postDataJSON() as { language: string }).language).toBe("en");
  expect((await answer).status()).toBe(200);
  const signer = ((await ok(page, "GET", `${base}/signing`)).signing as { signers: { id: string }[] }).signers[0]!;
  const day = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
  await ok(page, "POST", `${base}/signers/${signer.id}/paper`, { file_id: await upload(page, PNG, "scan.png", "image/png"), signed_on: day });
  await forgetSignedPdf(made.id);

  await page.goto(`${s.base}/documents/${made.id}`);
  const card = page.locator(".card").filter({ has: page.getByRole("heading", { name: t("documents.signed_pdf"), exact: true }) });
  await expect(card).toContainText(t("documents.signed_pdf_late"));
  await card.getByRole("button", { name: t("documents.signed_pdf_make"), exact: true }).click();
  await expect(card.getByRole("link", { name: t("documents.signed_pdf_record_download"), exact: true })).toBeVisible();
  await expect(card).toContainText(t("documents.pdf_link_none"));
});
