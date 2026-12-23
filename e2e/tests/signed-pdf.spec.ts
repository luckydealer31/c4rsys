import { readFile } from "node:fs/promises";

import { expect, test } from "@playwright/test";

import { createCompany, ok, registerUser, uniqueEmail, waitForServer, type Body } from "../lib/api";
import { mailCode } from "../lib/docker";
import { t } from "../lib/i18n";

// Customer's decisions П-1…П-10 of 24.12.2026: once everyone has signed, the document has one
// sealed PDF; a file someone holds is checked against it.
test("a document signed by everyone has a sealed PDF that shows a later change", async ({ page }) => {
  await waitForServer(page);
  const email = uniqueEmail("signedpdf");
  await registerUser(page, email, "Анна", "Петрова");
  const s = await createCompany(page);
  const party = (await ok(page, "POST", `/c/${s.cmp}/counterparties`, {
    kind: "company",
    company_name: "Garage Ltd",
    contacts: [{ kind: "email", value: "g@x.example" }],
  })).counterparty as { id: string };
  const { templates } = (await ok(page, "GET", `/c/${s.cmp}/document-templates`)) as { templates: { id: string; title: string }[] };
  const template = templates.find((x) => x.title === "Договор с поставщиком или исполнителем")!;
  const made = (await ok(page, "POST", `/c/${s.cmp}/documents/from-template`, { template_id: template.id, source_id: party.id })).document as {
    id: string;
    version: number;
  };
  const base = `/c/${s.cmp}/documents/${made.id}`;
  const signing = (await ok(page, "GET", `${base}/signing`)).signing as { candidates: { role: string; id: string }[] };
  await ok(page, "POST", `${base}/signing`, {
    expected_version: made.version,
    signers: signing.candidates.map(({ role, id }) => ({ role, id })),
  });

  // The counterparty signed on paper, the scan is entered; the company signs in the interface.
  await page.goto(`${s.base}/documents/${made.id}`);
  const card = page.locator(".card").filter({ has: page.getByRole("heading", { name: t("documents.signed_pdf"), exact: true }) });
  const signers = page.locator(".card").filter({ has: page.getByRole("heading", { name: t("documents.signing"), exact: true }) });
  await expect(signers).toBeVisible();
  await expect(card).toHaveCount(0);
  const found = (await ok(page, "GET", `${base}/signing`)).signing as { signers: { id: string; role: string }[] };
  const other = found.signers.find((x) => x.role === "counterparty")!;
  const scan = await page.evaluate(async () => {
    const token = document.cookie.match(/csrftoken=([^;]+)/)?.[1] ?? "";
    const body = new FormData();
    body.append("file", new File(["%PDF-1.4\n%%EOF"], "scan.pdf", { type: "application/pdf" }));
    const answer = await fetch("/api/files?purpose=company_document", {
      method: "POST",
      headers: { "X-CSRFToken": token, "Idempotency-Key": crypto.randomUUID() },
      body,
    });
    return ((await answer.json()) as { file: { id: string } }).file.id;
  });
  await ok(page, "POST", `${base}/signers/${other.id}/paper`, { file_id: scan, signed_on: new Date(Date.now() - 86_400_000).toISOString().slice(0, 10) } as Body);
  await page.reload();
  await expect(card).toHaveCount(0);
  const before = await mailCode(email);
  await signers.getByRole("button", { name: t("documents.get_code"), exact: true }).click();
  await signers.getByLabel(t("documents.code")).fill(await mailCode(email, before));
  await signers.getByRole("button", { name: t("documents.sign"), exact: true }).click();

  // The file is there at once.
  await expect(card).toContainText(t("documents.signed_pdf_ready"));
  const waiting = page.waitForEvent("download");
  await card.getByRole("link", { name: t("documents.signed_pdf_download"), exact: true }).click();
  const file = await waiting;
  expect(file.suggestedFilename()).toMatch(/^\d+-v1-signed\.pdf$/);
  const content = await readFile(await file.path());
  expect(content.subarray(0, 5).toString()).toBe("%PDF-");

  const check = card.getByLabel(t("documents.signed_pdf_check"));
  const answer = card.getByRole("status");
  const give = (buffer: Buffer) => check.setInputFiles({ name: "x.pdf", mimeType: "application/pdf", buffer });
  await give(content);
  await expect(answer).toHaveText(t("documents.signed_pdf_same", { version: 1 }));
  const spoiled = Buffer.from(content);
  const at = spoiled.indexOf("stream") + 40;
  spoiled[at] = spoiled[at]! ^ 1;
  await give(spoiled);
  await expect(answer).toHaveText(t("documents.signed_pdf_changed"));
  await give(Buffer.from("%PDF-1.4\n%%EOF"));
  await expect(answer).toHaveText(t("documents.signed_pdf_not_sealed"));
});
