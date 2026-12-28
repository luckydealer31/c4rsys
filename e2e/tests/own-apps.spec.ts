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
