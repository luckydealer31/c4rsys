import { readFile } from "node:fs/promises";

import { expect, test } from "@playwright/test";

import { createCompany, ok, registerUser, uniqueEmail, waitForServer } from "../lib/api";
import { mailCode, mailUrl } from "../lib/docker";
import { t } from "../lib/i18n";

// Customer's decisions П-3, П-4 of 24.12.2026: the client gets a letter with a link to the signed
// PDF for 30 days; the company sends a new one, and the former one stops working.
test("the client downloads the signed PDF by the link from the letter", async ({ page, browser, baseURL }) => {
  await waitForServer(page);
  const email = uniqueEmail("pdflink");
  const client = uniqueEmail("pdfclient");
  await registerUser(page, email, "Анна", "Петрова");
  const s = await createCompany(page);
  const person = (await ok(page, "POST", `/c/${s.cmp}/clients`, {
    kind: "person",
    last_name: "Иванов",
    first_name: "Иван",
    contacts: [{ kind: "email", value: client }],
  })).client as { id: string };
  const kinds = (await ok(page, "GET", `/c/${s.cmp}/document-kinds`)).kinds as { id: string }[];
  const own = (await ok(page, "POST", `/c/${s.cmp}/document-templates`, {
    title: "Договор",
    kind_id: kinds[0]!.id,
    source: "client",
    language: "ru",
    content: "# Договор\n\nКлиент: {{client.full_name}}",
    signers: { client: true },
  })).template as { id: string };
  const made = (await ok(page, "POST", `/c/${s.cmp}/documents/from-template`, { template_id: own.id, source_id: person.id })).document as {
    id: string;
    version: number;
  };
  const base = `/c/${s.cmp}/documents/${made.id}`;
  await ok(page, "POST", `${base}/signing`, { expected_version: made.version, signers: [{ role: "client", id: person.id }] });
  const signer = ((await ok(page, "GET", `${base}/signing`)).signing as { signers: { id: string }[] }).signers[0]!;
  await ok(page, "POST", `${base}/signers/${signer.id}/invite`, { email: client });

  // The client signs by the personal link, in a browser of his own, without an account.
  const context = await browser.newContext({ locale: "ru-RU" });
  const his = await context.newPage();
  await his.goto(await mailUrl(client, "sign"));
  await his.getByRole("button", { name: t("documents.get_code"), exact: true }).click();
  await his.getByLabel(t("documents.code")).fill(await mailCode(client));
  await his.getByRole("button", { name: t("documents.sign"), exact: true }).click();
  await expect(his.getByText(t("documents.link_answer_signed"))).toBeVisible();

  const first = await mailUrl(client, "signed");
  await his.goto(first);
  await expect(his.getByRole("heading", { name: /Договор/ })).toBeVisible();
  const waiting = his.waitForEvent("download");
  await his.getByRole("link", { name: t("documents.signed_pdf_download"), exact: true }).click();
  const file = await waiting;
  expect(file.suggestedFilename()).toMatch(/^\d+-v1-signed\.pdf$/);
  const content = await readFile(await file.path());
  expect(content.subarray(0, 5).toString()).toBe("%PDF-");

  // The company sees where it was sent and sends a new link.
  await page.goto(`${s.base}/documents/${made.id}`);
  const card = page.locator(".card").filter({ has: page.getByRole("heading", { name: t("documents.signed_pdf"), exact: true }) });
  await expect(card).toContainText(client);
  await card.getByRole("button", { name: t("documents.send_link_again"), exact: true }).click();
  const second = await mailUrl(client, "signed", first);
  await his.goto(first);
  await expect(his.getByText(t("errors.signing_link_revoked"))).toBeVisible();
  await his.goto(second);
  await expect(his.getByRole("link", { name: t("documents.signed_pdf_download"), exact: true })).toBeVisible();

  await card.getByRole("button", { name: t("documents.revoke_link"), exact: true }).click();
  await expect(card).toContainText(t("documents.pdf_link_none"));
  await his.reload();
  await expect(his.getByText(t("errors.signing_link_revoked"))).toBeVisible();
  await context.close();

  // The personal cabinet has the file whatever happens to the links.
  const cabinetUrl = new URL(baseURL ?? "http://localhost:5173");
  cabinetUrl.hostname = "cabinet.localhost";
  const cabinet = await browser.newContext({ baseURL: cabinetUrl.origin, locale: "ru-RU", ignoreHTTPSErrors: true });
  const home = await cabinet.newPage();
  await home.goto("/");
  await registerUser(home, client, "Иван", "Иванов");
  await ok(page, "POST", `/c/${s.cmp}/profile-links`, { card_type: "client", card_id: person.id, target: client });
  await home.goto("/");
  await home.getByRole("button", { name: t("links.accept") }).click();
  await expect(home.getByTestId("linked-companies")).toContainText("Тест Аренда");
  await home.goto(`/documents/${made.id}`);
  const inCabinet = home.waitForEvent("download");
  await home.getByRole("link", { name: t("documents.signed_pdf_download"), exact: true }).click();
  expect((await readFile(await (await inCabinet).path())).equals(content)).toBe(true);
  await cabinet.close();
});
