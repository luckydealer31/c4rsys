import { expect, test } from "@playwright/test";

import { violations } from "../lib/a11y";
import { bangkokIso, createCompany, ok, registerUser, uniqueEmail, waitForServer } from "../lib/api";
import { t } from "../lib/i18n";
import { sideScroll } from "../lib/mobile";

type Op = { id: string; version: number; state: string; jobs: { id: string; version: number; state: string }[] };

// Customer's decision of 26.12.2026: an employee marks what the service of a vehicle waits for —
// the parts, the client's answer, a contractor; the board says at once why the vehicle stands.
test("the board says what a vehicle waits for", async ({ page, browser, baseURL }) => {
  await waitForServer(page);
  await registerUser(page, uniqueEmail("waits"), "Анна", "Петрова");
  const s = await createCompany(page);
  const c = `/c/${s.cmp}`;
  await ok(page, "POST", `${c}/modules/service/connect`, { locations: [s.location] });
  const work = (await ok(page, "POST", `${c}/service/works`, { name: "Замена ремня", pricing: "fixed", price: "900" })).work as { id: string };
  const read = async (id: string) => (await ok(page, "GET", `${c}/service/operations/${id}`)).operation as Op;
  const plate = "1กข 4521";
  const scooter = (
    await ok(page, "POST", `${c}/vehicles`, { name: "Honda PCX", location_id: s.location, odometer_unit: "km", vehicle_type: "motorcycle", plate })
  ).vehicle as { id: string };
  const made = (
    await ok(page, "POST", `${c}/service/operations`, {
      vehicle_card_id: scooter.id,
      location_id: s.location,
      client_id: s.client,
      reason: "Шум при разгоне",
      planned_start: bangkokIso(-1, "10:00"),
      planned_end: bangkokIso(1, "18:00"),
      work_ids: [work.id],
    })
  ).operation as Op;
  await ok(page, "POST", `${c}/service/operations/${made.id}/accept`, {
    accepted_at: bangkokIso(-1, "10:30"),
    post_id: null,
    expected_version: made.version,
  });

  const card = `${s.base}/service/operations/${made.id}`;
  const facts = page.getByTestId("service-facts");
  const title = page.getByRole("heading", { level: 1 });
  const change = facts.getByRole("button", { name: t("service.waits_change"), exact: true });
  const window = page.getByRole("dialog");
  const choice = (kind: string) => window.getByRole("group", { name: t(`service.wait_${kind}`), exact: true });
  const comment = (kind: string) => choice(kind).getByLabel(t("service.wait_comment"));
  const save = window.getByRole("button", { name: t("common.save"), exact: true });

  await page.goto(card);
  await expect(facts).toContainText(t("service.waits_nothing"));
  await change.click();
  await choice("parts").getByRole("checkbox").check();
  await comment("parts").fill("ремень вариатора, будет 29-го");
  await choice("contractor").getByRole("checkbox").check();
  expect(await violations(page)).toEqual([]);
  await save.click();
  await expect(window).toHaveCount(0);
  await expect(title).toContainText(t("service.wait_parts"));
  await expect(title).toContainText(t("service.wait_contractor"));
  await expect(facts).toContainText("ремень вариатора, будет 29-го");
  expect(await violations(page)).toEqual([]);
  // A mark holds nothing: the next step is the same.
  await expect(page.getByTestId("next-step")).toHaveAttribute("data-step", "start");

  // The board of the dashboard, its search and the list.
  const onBoard = page.locator(".board-card");
  const search = async (words: string) => {
    await page.getByRole("searchbox", { name: t("search.section_placeholder"), exact: true }).fill(words);
    await page.keyboard.press("Enter");
  };
  await page.goto(`${s.base}/dashboards?tab=service`);
  // The choices of the dashboard of the service (customer's remarks of 31.12.2026): the days,
  // the location, the posts; no choice of the application — it is the service alone; the works
  // are a short list that is scrolled and stays inside the screen.
  const choices = page.locator(".report-filters");
  await expect(choices.getByLabel(t("reports.location"))).toBeVisible();
  await expect(choices.getByLabel(t("reports.app"))).toHaveCount(0);
  await expect(choices.locator("input")).toHaveCount(0);
  const worksPick = choices.getByRole("button", { name: t("reports.system_work"), exact: true });
  await expect(worksPick).toHaveText(t("reports.all_works"));
  await worksPick.click();
  const worksList = page.getByRole("listbox", { name: t("reports.system_work") });
  const worksBox = (await worksList.boundingBox())!;
  expect(worksBox.height).toBeLessThanOrEqual(240);
  expect(worksBox.y + worksBox.height).toBeLessThanOrEqual(720);
  expect(worksBox.y).toBeGreaterThanOrEqual(0);
  expect(await worksList.getByRole("option").count()).toBeGreaterThan(5);
  const firstWork = (await worksList.getByRole("option").nth(1).textContent())!;
  await worksList.getByRole("option").nth(1).click();
  await expect(worksList).toHaveCount(0);
  await expect(worksPick).toHaveText(firstWork);
  await worksPick.click();
  await worksList.getByRole("option").first().click();
  await expect(worksPick).toHaveText(t("reports.all_works"));
  await expect(onBoard).toContainText(t("service.wait_parts"));
  await expect(onBoard).toContainText("ремень вариатора, будет 29-го");
  await expect(onBoard).toContainText(t("service.wait_contractor"));
  expect(await violations(page)).toEqual([]);
  await search("ждём ответа");
  await expect(onBoard).toHaveCount(0);
  await search("ждём запчасти");
  await expect(onBoard).toHaveCount(1);
  await page.goto(`${s.base}/service?tab=work`);
  const row = page.locator("table tbody tr").filter({ hasText: "Шум при разгоне" });
  await expect(row).toContainText(plate);
  await expect(row).toContainText(t("service.wait_parts"));
  await expect(row).toContainText(t("service.wait_contractor"));
  expect(await violations(page)).toEqual([]);

  // The mechanic sees them on a phone and does not change them.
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
  await mechanic.goto(`${s.base}/service`);
  const vehicle = mechanic.getByTestId("my-vehicle");
  await expect(vehicle).toContainText(t("service.wait_parts"));
  await expect(vehicle).toContainText("ремень вариатора, будет 29-го");
  expect(await sideScroll(mechanic)).toBe(0);
  await mechanic.goto(card);
  await expect(mechanic.getByTestId("service-facts")).toContainText("ремень вариатора, будет 29-го");
  await expect(mechanic.getByRole("button", { name: t("service.waits_change") })).toHaveCount(0);
  expect(await sideScroll(mechanic)).toBe(0);
  expect(await violations(mechanic)).toEqual([]);
  await phone.close();

  // The parts have come: the mark is taken off, the other one stays.
  await page.goto(card);
  await change.click();
  await expect(comment("parts")).toHaveValue("ремень вариатора, будет 29-го");
  await choice("parts").getByRole("checkbox").uncheck();
  await save.click();
  await expect(title).not.toContainText(t("service.wait_parts"));
  await expect(title).toContainText(t("service.wait_contractor"));

  // The end of the service ends the waiting.
  const job = (await read(made.id)).jobs[0]!;
  const begun = (
    await ok(page, "POST", `${c}/service/jobs/${job.id}/start`, { expected_version: job.version })
  ).operation as Op;
  await ok(page, "POST", `${c}/service/jobs/${job.id}/complete`, {
    actual_end: new Date().toISOString(),
    odometer: "10500",
    expected_version: begun.jobs[0]!.version,
  });
  await ok(page, "POST", `${c}/service/operations/${made.id}/finish`, { expected_version: (await read(made.id)).version });
  await page.goto(card);
  await expect(title).toContainText(t("service.state_works_done"));
  await expect(title).not.toContainText(t("service.wait_contractor"));
  await expect(change).toHaveCount(0);
});
