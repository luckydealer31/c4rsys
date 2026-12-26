import { expect, test, type Page } from "@playwright/test";

import { violations } from "../lib/a11y";
import { bangkokIso, createCompany, ok, registerUser, uniqueEmail, waitForServer } from "../lib/api";
import { t } from "../lib/i18n";
import { PHOTO, sideScroll } from "../lib/mobile";

type Op = { id: string; version: number; jobs: { id: string; version: number; name: string; price: string | null; photos: string[] }[] };

/** What the page says has no price in it: neither the sums of the works nor the currency. */
async function noPrices(page: Page) {
  const text = await page.locator("main").innerText();
  expect(text).not.toMatch(/THB|฿|777|1333/);
  expect(text).not.toContain(t("service.price_unknown"));
}

// Customer's decisions of 26.12.2026: a mechanic opens «Service» on their own works, takes a free
// one, begins it in one tap, finishes it with photos, writes down a problem — and sees no price
// anywhere. The same screen stands in the window of the Telegram bot.
test("a mechanic does the works from a phone without seeing the prices", async ({ page, browser, baseURL }) => {
  await waitForServer(page);
  await registerUser(page, uniqueEmail("workshop"), "Анна", "Петрова");
  const s = await createCompany(page);
  const c = `/c/${s.cmp}`;
  await ok(page, "POST", `${c}/modules/service/connect`, { locations: [s.location] });
  const works: string[] = [];
  for (const [name, price] of [["Замена масла", "777"], ["Замена колодок", "1333"]]) {
    works.push(((await ok(page, "POST", `${c}/service/works`, { name, pricing: "fixed", price })).work as { id: string }).id);
  }
  const read = async (id: string) => (await ok(page, "GET", `${c}/service/operations/${id}`)).operation as Op;
  const made = (
    await ok(page, "POST", `${c}/service/operations`, {
      vehicle_card_id: s.vehicle,
      location_id: s.location,
      client_id: s.client,
      reason: "Плановое ТО",
      planned_start: bangkokIso(-1, "10:00"),
      planned_end: bangkokIso(-1, "18:00"),
      work_ids: works,
    })
  ).operation as Op;

  // The mechanic, on a phone.
  const phone = await browser.newContext({
    locale: "ru-RU",
    timezoneId: "Asia/Bangkok",
    ignoreHTTPSErrors: true,
    baseURL,
    viewport: { width: 390, height: 844 },
  });
  const mechanic = await phone.newPage();
  await registerUser(mechanic, uniqueEmail("mechanic"), "Олег", "Смирнов");
  const me = (await ok(mechanic, "GET", "/me")).user as { public_id: string };
  const invitation = (
    await ok(page, "POST", `${c}/employees/invitations`, { target: me.public_id, position_name: "Механик", rights: [{ type: "set", set: "mechanic" }] })
  ).invitation as { id: string };
  await ok(mechanic, "POST", `/invitations/${invitation.id}/accept`);

  // «Service» opens on the works of the mechanic; there are none, the free ones are below.
  await mechanic.goto(`${s.base}/service`);
  await expect(mechanic.getByRole("tab", { name: t("service.tab_my"), exact: true })).toHaveAttribute("aria-selected", "true");
  await expect(mechanic.getByText(t("service.my_none_take"))).toBeVisible();
  const free = mechanic.getByTestId("my-free");
  const mine = mechanic.getByTestId("my-mine");
  const oil = mine.getByTestId("my-work").filter({ hasText: "Замена масла" });
  const pads = mine.getByTestId("my-work").filter({ hasText: "Замена колодок" });
  const press = (name: string) => mechanic.getByRole("dialog").getByRole("button", { name, exact: true }).click();
  await expect(free.getByTestId("my-vehicle")).toHaveCount(1);
  await expect(free.getByTestId("my-work")).toHaveCount(2);
  await free.getByTestId("my-work").filter({ hasText: "Замена масла" }).getByRole("button", { name: t("service.take"), exact: true }).click();

  // Taken, but the vehicle is not in the service yet: nothing to begin.
  await expect(oil).toContainText(t("service.my_not_accepted"));
  await expect(oil.getByRole("button")).toHaveCount(0);
  await ok(page, "POST", `${c}/service/operations/${made.id}/accept`, {
    expected_version: (await read(made.id)).version,
    accepted_at: bangkokIso(-1, "10:00"),
  });
  await mechanic.reload();
  await expect(mine).toContainText(t("service.board_overdue"));
  await noPrices(mechanic);
  expect(await violations(mechanic)).toEqual([]);
  expect(await sideScroll(mechanic)).toBe(0);

  // One tap — and the work goes, by the clock of the server.
  await oil.getByRole("button", { name: t("service.start"), exact: true }).click();
  await expect(oil).toHaveAttribute("data-state", "in_progress");
  await expect(mechanic.getByRole("dialog")).toHaveCount(0);

  // «Found a problem» is written to the vehicle and this service.
  await mine.getByRole("button", { name: t("service.my_problem"), exact: true }).click();
  const form = mechanic.getByRole("dialog");
  await form.getByLabel(t("findings.what")).fill("Стёрты передние колодки");
  await form.getByRole("radio", { name: new RegExp(`^${t("findings.urgency_now")}`) }).check();
  await form.locator("input[type=file]:not([capture])").setInputFiles({ name: "pads.png", mimeType: "image/png", buffer: PHOTO });
  await expect(form.locator(".media-thumb img")).toHaveCount(1);
  await press(t("common.save"));
  await expect(form).toHaveCount(0);
  await expect(mine).toContainText(t("findings.board", { n: "1" }));

  // «Done»: the odometer is needed, the photos are not; the price is not asked for.
  await oil.getByRole("button", { name: t("service.my_done"), exact: true }).click();
  const done = form.getByRole("button", { name: t("service.my_done"), exact: true });
  await expect(done).toBeDisabled();
  await form.getByLabel(t("service.odometer")).fill("10500");
  await form.getByLabel(t("service.comment")).fill("Масло 10W-40");
  await form.locator("input[type=file]:not([capture])").setInputFiles([
    { name: "one.png", mimeType: "image/png", buffer: PHOTO },
    { name: "two.png", mimeType: "image/png", buffer: PHOTO },
  ]);
  await expect(form.locator(".media-thumb img")).toHaveCount(2);
  expect(await violations(mechanic)).toEqual([]);
  expect(await sideScroll(mechanic)).toBe(0);
  await done.click();
  await expect(form).toHaveCount(0);
  const finished = mechanic.getByTestId("my-finished");
  await expect(finished).toContainText("Замена масла");
  await expect(finished).toContainText("Масло 10W-40");
  await expect(finished.locator(".media-thumb img")).toHaveCount(2);

  // The second work on the same vehicle: the odometer is known already. It is terminated — the
  // price of what was done is not the mechanic's.
  await free.getByRole("button", { name: t("service.take"), exact: true }).click();
  await pads.getByRole("button", { name: t("service.start"), exact: true }).click();
  await pads.getByRole("button", { name: t("service.my_done"), exact: true }).click();
  await expect(form.getByLabel(t("service.odometer"))).toHaveValue("10500");
  await mechanic.keyboard.press("Escape");
  await expect(form).toHaveCount(0);
  await pads.getByRole("button", { name: t("service.terminate_job"), exact: true }).click();
  await expect(form).toContainText(t("service.price_by_manager"));
  await expect(form.getByLabel(t("service.price"))).toHaveCount(0);
  await form.getByLabel(t("service.end_reason")).fill("Нет колодок");
  await press(t("service.terminate_job"));
  await expect(form).toHaveCount(0);
  await expect(finished).toContainText("Нет колодок");
  await expect(mechanic.getByText(t("service.my_none"), { exact: true })).toBeVisible();
  await noPrices(mechanic);

  // No prices on the other pages of the service either, and the server does not send them.
  const sent = (await ok(mechanic, "GET", `${c}/service/operations/${made.id}`)).operation as Op;
  expect(sent.jobs.map((job) => job.price)).toEqual([null, null]);
  for (const [path, seen] of [
    [`/service/operations/${made.id}`, "Замена масла"],
    ["/service?tab=catalog", "Замена колодок"],
    [`/vehicles/${s.vehicle}?tab=service`, "Замена масла"],
  ] as const) {
    await mechanic.goto(`${s.base}${path}`);
    await expect(mechanic.getByText(seen).first()).toBeVisible();
    await noPrices(mechanic);
    expect(await sideScroll(mechanic)).toBe(0);
  }

  // The window of the Telegram bot: the same screen from its menu, and nothing that leads out of it.
  await mechanic.evaluate(() => window.sessionStorage.setItem("c4r-mini", "1"));
  await mechanic.goto(`${s.base}/app`);
  await mechanic.getByRole("link", { name: t("service.tab_my"), exact: true }).click();
  await expect(mechanic).toHaveURL(new RegExp(`${s.base}/app/works$`));
  await expect(mechanic.getByTestId("my-finished")).toContainText("Замена масла");
  await expect(mechanic.getByRole("link", { name: t("service.my_open"), exact: true })).toHaveCount(0);
  expect(await violations(mechanic)).toEqual([]);
  expect(await sideScroll(mechanic)).toBe(0);
  await mechanic.evaluate(() => window.sessionStorage.removeItem("c4r-mini"));

  // The director sees the prices and the photos of the work; the operations open first for them.
  await page.goto(`${s.base}/service`);
  await expect(page.getByRole("tab", { name: t("service.tab_work"), exact: true })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("tab", { name: t("service.tab_my"), exact: true })).toBeVisible();
  await page.goto(`${s.base}/service/operations/${made.id}`);
  const work = page.getByTestId("service-job").filter({ hasText: "Замена масла" });
  await expect(work).toContainText("777 THB");
  await expect(work.locator(".media-thumb img")).toHaveCount(2);
  expect(await violations(page)).toEqual([]);
  await page.goto(`${s.base}/vehicles/${s.vehicle}?tab=service`);
  const row = page.getByRole("row").filter({ hasText: "Замена масла" });
  await expect(row).toContainText("777 THB");
  await expect(row.locator(".media-thumb img")).toHaveCount(2);

  // The right shows them to the mechanic too — but not on their screen of works.
  const employees = (await ok(page, "GET", `${c}/employees`)).employees as { id: string; version: number; user: { public_id: string } | null }[];
  const employee = employees.find((e) => e.user?.public_id === me.public_id)!;
  const rights = [{ type: "set", set: "mechanic" }, { type: "grant", permission: "service.price.view" }];
  await ok(page, "PUT", `${c}/employees/${employee.id}/rights`, { rights, expected_version: employee.version });
  await mechanic.goto(`${s.base}/service/operations/${made.id}`);
  await expect(mechanic.getByTestId("service-job").filter({ hasText: "Замена масла" })).toContainText("777 THB");
  await mechanic.goto(`${s.base}/service`);
  await expect(mechanic.getByTestId("my-finished")).toContainText("Замена масла");
  await noPrices(mechanic);
});
