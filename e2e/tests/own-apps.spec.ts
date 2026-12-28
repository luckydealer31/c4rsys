import { expect, test, type Page } from "@playwright/test";

import { violations, violationsNow } from "../lib/a11y";
import { ok, registerUser, uniqueEmail, waitForServer } from "../lib/api";
import { t } from "../lib/i18n";

// The page of the company's program, on its own site. It tells what it knows of the page around
// it: nothing is to be known — neither its contents nor its address — and it cannot lead it away.
const PROGRAM = `<!doctype html><html lang="ru"><head><title>Обзвон</title></head><body><main>
<h1>Кому позвонить сегодня</h1><p id="known"></p><button type="button">Увести</button></main><script>
let seen; try { seen = window.top.document.title } catch { seen = "ничего" }
document.getElementById("known").textContent = "Видно: " + seen + ". Откуда: " + (document.referrer || "неизвестно");
document.querySelector("button").onclick = () => { try { window.top.location.href = "https://calls.example.com/away" } catch {} };
</script></body></html>`;

const serve = (page: Page) =>
  page.context().route("https://calls.example.com/**", (route) =>
    route.fulfill({ contentType: "text/html; charset=utf-8", body: PROGRAM }),
  );

// Customer's decisions of 28.12.2026 (ТЗ § 25.7.4): the owner adds an application of the
// company's own to the catalog; its page opens inside c4rsys, from the menu of every employee.
test("a company adds an application of its own and opens its page from the menu", async ({ page, browser, baseURL }) => {
  await waitForServer(page);
  await serve(page);
  await registerUser(page, uniqueEmail("own-app"), "Анна", "Петрова");
  const add = async (name: string) =>
    `/c/${((await ok(page, "POST", "/companies", { display_name: name, timezone: "Asia/Bangkok", main_currency: "THB" })).company as { public_id: string }).public_id}`;
  const c = await add("Прокат");
  const other = await add("Другая");
  const name = "Обзвон клиентов";
  const menu = (who: Page) => who.locator(".rail").getByRole("link", { name, exact: true });
  const card = page.getByRole("region", { name, exact: true });
  const form = page.getByRole("dialog", { name: t("own_apps.add"), exact: true });

  await page.goto(`${c}/company/apps`);
  await page.getByRole("button", { name: t("own_apps.add"), exact: true }).click();
  await form.getByLabel(t("own_apps.name"), { exact: true }).fill(name);
  await form.getByLabel(t("own_apps.about"), { exact: true }).fill("Список клиентов, которым пора позвонить.");
  // Only a page over https can be shown inside c4rsys: the refusal says so, nothing is lost.
  const address = form.getByRole("textbox").nth(2);
  await address.fill("http://calls.example.com/list");
  await form.getByRole("button", { name: t("own_apps.add_button"), exact: true }).click();
  await expect(form.getByRole("alert")).toHaveText(t("errors.app_url_not_https"));
  expect(await violations(page)).toEqual([]);
  await address.fill("https://calls.example.com/list");
  await form.getByRole("button", { name: t("own_apps.add_button"), exact: true }).click();
  await expect(form).toHaveCount(0);
  // The window has closed under the pointer: it may stand over the button of a card now.
  await page.mouse.move(0, 0);

  // A card like the others, marked as the company's own, and on at once.
  await expect(card).toContainText(t("own_apps.only_yours"));
  await expect(card.getByRole("button", { name: `${t("apps.enabled")}: ${name}`, exact: true })).toBeVisible();
  const boxes = await page.locator(".app-card").evaluateAll((all) => all.map((one) => one.getBoundingClientRect()).map((r) => [r.width, r.height]));
  expect(boxes).toHaveLength(5);
  for (const [width, height] of boxes)
    expect(Math.abs(width - boxes[0][0]) + Math.abs(height - boxes[0][1])).toBeLessThan(1);
  expect(await violations(page)).toEqual([]);

  // The page inside c4rsys, with the menu beside it.
  await menu(page).click();
  await expect(page).toHaveURL(/\/apps\/[0-9a-f-]{36}$/);
  await expect(page.getByRole("heading", { name, level: 1 })).toBeVisible();
  const frame = page.frameLocator(`iframe[title="${name}"]`);
  await expect(frame.getByRole("heading", { name: "Кому позвонить сегодня" })).toBeVisible();
  await expect(frame.locator("#known")).toHaveText("Видно: ничего. Откуда: неизвестно");
  expect(await violationsNow(page)).toEqual([]);
  const here = page.url();
  await frame.getByRole("button", { name: "Увести" }).click();
  await page.waitForTimeout(500);
  expect(page.url()).toBe(here);
  const link = page.getByRole("link", { name: t("own_apps.new_tab"), exact: true });
  await expect(link).toHaveAttribute("href", "https://calls.example.com/list");
  await expect(link).toHaveAttribute("rel", "noopener noreferrer");
  // The frame takes the rest of the window and the page itself does not scroll.
  const room = await page.evaluate(() => ({
    frame: document.querySelector("iframe")!.getBoundingClientRect().height,
    extra: document.documentElement.scrollHeight - window.innerHeight,
  }));
  expect(room.frame).toBeGreaterThan(420);
  expect(room.extra).toBeLessThanOrEqual(1);

  // Another company knows nothing of it.
  await page.goto(`${other}/company/apps`);
  await expect(page.locator(".app-card")).toHaveCount(4);
  await expect(menu(page)).toHaveCount(0);

  // An employee who is neither an owner nor a full administrator has it in the menu, but does not
  // manage it.
  const own = await browser.newContext({ baseURL, locale: "ru-RU" });
  const worker = await own.newPage();
  await serve(worker);
  await registerUser(worker, uniqueEmail("own-app-worker"), "Иван", "Смирнов");
  const target = ((await ok(worker, "GET", "/me")).user as { public_id: string }).public_id;
  const invitation = (await ok(page, "POST", `${c}/employees/invitations`, {
    target,
    position_name: "Оператор",
    // Even the settings of the company are not enough to make applications of its own.
    rights: [{ type: "grant", permission: "company.settings" }],
  }))
    .invitation as { id: string };
  await ok(worker, "POST", `/invitations/${invitation.id}/accept`);
  await worker.goto(`${c}/company/apps`);
  await expect(menu(worker)).toBeVisible();
  await expect(worker.getByRole("button", { name: t("own_apps.add"), exact: true })).toHaveCount(0);
  await menu(worker).click();
  await expect(worker.frameLocator("iframe").getByRole("heading", { name: "Кому позвонить сегодня" })).toBeVisible();

  // It is changed in its window; a press on the card opens it.
  await page.goto(`${c}/company/apps`);
  await card.click({ position: { x: 40, y: 100 } });
  const about = page.getByRole("dialog", { name, exact: true });
  await expect(about).toContainText("https://calls.example.com/list");
  expect(await violations(page)).toEqual([]);
  await about.getByRole("button", { name: t("own_apps.change"), exact: true }).click();
  const change = page.getByRole("dialog", { name: t("own_apps.change_title"), exact: true });
  await change.getByRole("textbox").nth(1).fill("Кому и когда звонить.");
  await change.getByRole("button", { name: t("common.save"), exact: true }).click();
  await expect(about).toContainText("Кому и когда звонить.");
  await page.keyboard.press("Escape");
  await expect(about).toHaveCount(0);

  // Switched off, it leaves the menu, and its page says so.
  await card.getByRole("button", { name: `${t("apps.enabled")}: ${name}`, exact: true }).hover();
  await card.getByRole("button", { name: `${t("apps.disconnect")}: ${name}`, exact: true }).click();
  await expect(menu(page)).toHaveCount(0);
  await worker.reload();
  await expect(worker.getByText(t("own_apps.not_on"))).toBeVisible();
  await expect(worker.locator("iframe")).toHaveCount(0);
  await own.close();

  // Deleted only after a question.
  await page.getByRole("button", { name: `${t("apps.more")}: ${name}`, exact: true }).click();
  await about.getByRole("button", { name: t("own_apps.delete"), exact: true }).click();
  await expect(about).toContainText(t("own_apps.delete_ask"));
  await about.getByRole("button", { name: t("locations.delete_confirm"), exact: true }).click();
  await expect(about).toHaveCount(0);
  await expect(page.locator(".app-card")).toHaveCount(4);
});

// Customer's decisions of 28.12.2026 (ТЗ § 25.7.5): what the application may read is chosen when it
// is made, nothing by itself: first the kinds of data, then every field under «More»; the documents
// of clients go by a mark of their own; the codes of the data are open to every developer by a
// link, without an account.
test("the program of a company reads by a key only what was marked for it", async ({ page, request, browser, baseURL }) => {
  await waitForServer(page);
  await registerUser(page, uniqueEmail("own-key"), "Анна", "Петрова");
  const made = await ok(page, "POST", "/companies", { display_name: "Прокат", timezone: "Asia/Bangkok", main_currency: "THB" });
  const c = `/c/${(made.company as { public_id: string }).public_id}`;
  await ok(page, "POST", `${c}/modules/rental/connect`);
  await ok(page, "POST", `${c}/clients`, {
    kind: "person",
    first_name: "Иван",
    last_name: "Смирнов",
    birth_date: "1990-05-17",
    contacts: [{ kind: "phone", value: "+66812345678" }],
  });
  const read = async (key: string, path: string) => {
    const answer = await request.get(`/api/v1${path}`, { headers: { Authorization: `Bearer ${key}` } });
    return [answer.status(), await answer.json()] as const;
  };

  await page.goto(`${c}/company/apps`);
  await page.getByRole("button", { name: t("own_apps.add"), exact: true }).click();
  const form = page.getByRole("dialog", { name: t("own_apps.add"), exact: true });
  await form.getByRole("textbox").nth(0).fill("Обзвон");
  await form.getByRole("textbox").nth(2).fill("https://calls.example.com/list");
  const mark = (data: string) => form.getByRole("checkbox", { name: t(`app_data.${data}`), exact: true });
  await expect(form.getByRole("checkbox", { checked: true })).toHaveCount(0);
  await expect(mark("client_documents")).toBeDisabled();
  await mark("clients").check();
  await expect(mark("client_documents")).not.toBeChecked();
  await mark("client_documents").check();
  // Without the clients there are no documents of theirs.
  await mark("clients").uncheck();
  await expect(mark("client_documents")).not.toBeChecked();
  await mark("clients").check();
  // Of the modules — only those the company has.
  await expect(mark("rentals")).toBeVisible();
  await expect(mark("tyres")).toHaveCount(0);
  expect(await violations(page)).toEqual([]);

  // «More» — a page of its own in the same window: money waits for a mark of its own.
  await form.getByRole("button", { name: `${t("apps.more")}: ${t("own_apps.data")}`, exact: true }).click();
  const fields = page.getByRole("dialog", { name: t("own_apps.data"), exact: true });
  const field = (code: string) => fields.locator("label", { has: page.getByText(code, { exact: true }) }).getByRole("checkbox");
  await expect(field("client.phone")).toBeChecked();
  await expect(field("client.debt")).not.toBeChecked();
  await expect(field("client.birth_date")).not.toBeChecked();
  await field("client.debt").check();
  await field("client.email").uncheck();
  expect(await fields.innerText()).not.toMatch(/api_codes|app_data|own_apps\./);
  expect(await violations(page)).toEqual([]);
  // Every kind has its names; a price brings the list it stands in.
  for (const kind of ["counterparties", "vehicles", "rentals", "orders"]) {
    await fields.getByRole("button", { name: new RegExp(`^${t(`app_data.${kind}`)}`) }).click();
    expect(await fields.innerText()).not.toMatch(/api_codes|app_data|own_apps\./);
  }
  // Escape goes back to the form with the marks kept.
  await page.keyboard.press("Escape");
  await expect(form.getByRole("textbox").nth(0)).toHaveValue("Обзвон");
  await expect(form).toContainText(t("own_apps.fields_chosen", { chosen: 12, total: 14 }));
  await form.getByRole("button", { name: t("own_apps.add_button"), exact: true }).click();

  // The key is offered at once and shown once.
  const window = page.getByRole("dialog", { name: "Обзвон", exact: true });
  await window.getByRole("button", { name: t("own_apps.key_make"), exact: true }).click();
  const shown = window.getByTestId("own-app-key");
  await expect(shown).toHaveText(/^c4r_[\w-]{40,}$/);
  const first = await shown.innerText();
  expect(await violations(page)).toEqual([]);
  await window.getByRole("button", { name: t("own_apps.done"), exact: true }).click();
  await expect(window).toHaveCount(0);

  const [status, body] = await read(first, "/clients?fields=client.full_name,client.phone,client.debt");
  expect(status).toBe(200);
  expect(body.items).toEqual([
    {
      "client.id": expect.any(String),
      "client.full_name": "Смирнов Иван",
      "client.phone": "+66812345678",
      "client.debt": [],
    },
  ]);
  const [closed, why] = await read(first, "/clients?fields=client.email");
  expect([closed, why.error.params]).toEqual([403, { data: "clients", code: "client.email" }]);
  expect((await read(first, "/client-documents"))[0]).toBe(403);
  expect((await read(first, "/rentals"))[0]).toBe(403);

  // The documents are opened afterwards; the reading of them is in the history of the application.
  await page.getByRole("button", { name: `${t("apps.more")}: Обзвон`, exact: true }).click();
  await expect(window.getByTestId("own-app-key")).toHaveCount(0);
  await expect(window).toContainText(first.slice(-4));
  await window.getByRole("button", { name: t("own_apps.change"), exact: true }).click();
  const change = page.getByRole("dialog", { name: t("own_apps.change_title"), exact: true });
  await change.getByRole("checkbox", { name: t("app_data.client_documents"), exact: true }).check();
  await change.getByRole("button", { name: t("common.save"), exact: true }).click();
  await expect(window).toContainText(t("app_data.client_documents"));
  const [, papers] = await read(first, "/client-documents");
  expect(papers.items[0]["client.birth_date"]).toBe("1990-05-17");
  await window.getByRole("button", { name: t("own_apps.history"), exact: true }).click();
  await expect(window.getByText(t("actions.company_app_read_documents"))).toBeVisible();
  // What was opened is told by its name.
  await expect(window.getByText(`${t("own_apps.opened")}: ${t("app_data.client_documents")}`, { exact: false })).toBeVisible();
  await expect(window.getByText(t("actions.company_app_key_issued"))).toBeVisible();
  expect(await violations(page)).toEqual([]);
  await window.getByRole("button", { name: t("rentals.back_to_card"), exact: true }).click();

  // A new key takes the place of the old one; a revoked key opens nothing.
  await window.getByRole("button", { name: t("own_apps.key_new"), exact: true }).click();
  await expect(window).toContainText(t("own_apps.key_new_ask"));
  await window.getByRole("button", { name: t("own_apps.key_make"), exact: true }).click();
  await expect(shown).toBeVisible();
  const second = await shown.innerText();
  expect(second).not.toBe(first);
  expect((await read(first, "/clients"))[0]).toBe(401);
  expect((await read(second, "/clients"))[0]).toBe(200);
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: `${t("apps.more")}: Обзвон`, exact: true }).click();
  await window.getByRole("button", { name: t("own_apps.key_revoke"), exact: true }).click();
  await window.getByRole("button", { name: t("own_apps.key_revoke"), exact: true }).click();
  await expect(window.getByRole("button", { name: t("own_apps.key_make"), exact: true })).toBeVisible();
  expect((await read(second, "/clients"))[0]).toBe(401);

  // The reference opens without an account, and every code of it has a name.
  const outside = await browser.newContext({ baseURL, locale: "ru-RU" });
  const developer = await outside.newPage();
  await developer.goto("/developers");
  await expect(developer.getByRole("heading", { name: t("developers.title"), level: 1 })).toBeVisible();
  const row = developer.getByRole("row").filter({ has: developer.getByText("client.full_name", { exact: true }) });
  await expect(row).toContainText(t("api_codes.client__full_name"));
  expect(await developer.locator("main").innerText()).not.toMatch(/api_codes|app_data|developers\./);
  expect(await violations(developer)).toEqual([]);
  await outside.close();
});

// Customer's remark of 28.12.2026: a module the company has must be among the data, a module it
// switches on later comes there by itself — and no application gets its data without a mark.
test("a module switched on brings its data to the choice, and opens nothing by itself", async ({ page }) => {
  await waitForServer(page);
  await registerUser(page, uniqueEmail("own-module"), "Анна", "Петрова");
  const made = await ok(page, "POST", "/companies", { display_name: "Прокат", timezone: "Asia/Bangkok", main_currency: "THB" });
  const c = `/c/${(made.company as { public_id: string }).public_id}`;
  const app = (await ok(page, "POST", `${c}/own-apps`, {
    name: "Обзвон",
    url: "https://calls.example.com/list",
    data_access: { orders: ["order.number"] },
  })).app as { data_access: Record<string, string[]> };
  expect(app.data_access).toEqual({ orders: ["order.number"] });
  const change = async () => {
    await page.goto(`${c}/company/apps`);
    await page.getByRole("button", { name: `${t("apps.more")}: Обзвон`, exact: true }).click();
    await page.getByRole("button", { name: t("own_apps.change"), exact: true }).click();
    const form = page.getByRole("dialog", { name: t("own_apps.change_title"), exact: true });
    await expect(form.getByRole("checkbox", { name: t("app_data.orders"), exact: true })).toBeChecked();
    return form.getByRole("checkbox", { name: t("app_data.tyres"), exact: true });
  };
  await expect(await change()).toHaveCount(0);
  await ok(page, "POST", `${c}/modules/tyres/connect`);
  const tyres = await change();
  await expect(tyres).toBeVisible();
  await expect(tyres).not.toBeChecked();
});
