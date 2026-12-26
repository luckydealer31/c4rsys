import { expect, test, type Page } from "@playwright/test";

import { violations } from "../lib/a11y";
import { bangkokIso, createCompany, newPassword, ok, registerUser, uniqueEmail, waitForServer } from "../lib/api";
import { mailCode } from "../lib/docker";
import { t } from "../lib/i18n";
import { PHOTO, sideScroll } from "../lib/mobile";

type Op = { id: string; version: number; jobs: { id: string; version: number; name: string }[] };

/** The client of the company in the personal cabinet, linked to the client card. */
async function linkedClient(director: Page, client: Page, cmp: string, card: string) {
  const email = uniqueEmail("client");
  await client.goto("/register");
  await client.getByLabel(t("auth.email")).fill(email);
  await client.getByRole("button", { name: t("auth.get_code") }).click();
  await client.getByLabel(t("auth.code")).fill(await mailCode(email));
  await client.getByRole("button", { name: t("auth.confirm") }).click();
  await client.getByLabel(t("auth.new_password")).fill(newPassword());
  await client.getByRole("button", { name: t("auth.create_account") }).click();
  await client.getByRole("button", { name: t("auth.backup_done") }).click();
  await ok(director, "POST", `/c/${cmp}/profile-links`, { card_type: "client", card_id: card, target: email });
  await client.goto("/");
  await client.getByRole("button", { name: t("links.accept") }).click();
  await client.getByRole("link", { name: /Тест Аренда/ }).click();
}

// Customer's decisions of 25–26.12.2026: a mechanic writes down what is found, the manager adds a
// work, the client sees the work with the description and the photo; what is not put right stays
// with the vehicle, comes up at the next intake and warns at the issue into a rental.
test("a finding of a mechanic goes from the phone to the client and stays with the vehicle", async ({ page, browser, baseURL }) => {
  await waitForServer(page);
  await registerUser(page, uniqueEmail("findings"), "Анна", "Петрова");
  const s = await createCompany(page);
  const c = `/c/${s.cmp}`;
  await ok(page, "POST", `${c}/modules/service/connect`, { locations: [s.location] });
  await ok(page, "PUT", `${c}/order-policy`, { require_approval: true });
  const works: string[] = [];
  for (const [name, price] of [["Замена масла", "500"], ["Замена колодок", "1200"]]) {
    works.push(((await ok(page, "POST", `${c}/service/works`, { name, pricing: "fixed", price })).work as { id: string }).id);
  }
  const read = async (id: string) => (await ok(page, "GET", `${c}/service/operations/${id}`)).operation as Op;
  const made = (
    await ok(page, "POST", `${c}/service/operations`, {
      vehicle_card_id: s.vehicle,
      location_id: s.location,
      client_id: s.client,
      reason: "Плановое ТО",
      work_ids: works.slice(0, 1),
    })
  ).operation as Op;
  await ok(page, "POST", `${c}/service/operations/${made.id}/accept`, { expected_version: made.version, accepted_at: bangkokIso(-1, "10:00") });
  let [job] = (await read(made.id)).jobs;
  await ok(page, "POST", `${c}/service/jobs/${job!.id}/start`, { expected_version: job!.version, actual_start: bangkokIso(-1, "11:00") });

  // The mechanic, on a phone.
  const context = { locale: "ru-RU", timezoneId: "Asia/Bangkok", ignoreHTTPSErrors: true };
  const phone = await browser.newContext({ ...context, baseURL, viewport: { width: 390, height: 844 } });
  const mechanic = await phone.newPage();
  await registerUser(mechanic, uniqueEmail("mechanic"), "Олег", "Смирнов");
  const me = (await ok(mechanic, "GET", "/me")).user as { public_id: string };
  const invitation = (
    await ok(page, "POST", `${c}/employees/invitations`, { target: me.public_id, position_name: "Механик", rights: [{ type: "set", set: "mechanic" }] })
  ).invitation as { id: string };
  await ok(mechanic, "POST", `/invitations/${invitation.id}/accept`);
  await mechanic.goto(`${s.base}/service/operations/${made.id}`);
  const theirs = mechanic.getByTestId("findings");
  await expect(theirs).toContainText(t("findings.none"));
  await theirs.getByRole("button", { name: t("findings.add"), exact: true }).click();
  const form = mechanic.getByRole("dialog");
  const save = form.getByRole("button", { name: t("common.save"), exact: true });
  await expect(save).toBeDisabled();
  await form.getByLabel(t("findings.what")).fill("Стёрты передние колодки");
  await form.getByRole("radio", { name: new RegExp(`^${t("findings.urgency_now")}`) }).check();
  await form.locator("input[type=file]:not([capture])").setInputFiles({ name: "pads.png", mimeType: "image/png", buffer: PHOTO });
  await expect(form.locator(".media-thumb img")).toHaveCount(1);
  expect(await violations(mechanic)).toEqual([]);
  expect(await sideScroll(mechanic)).toBe(0);
  await save.click();
  await expect(form).toHaveCount(0);
  const written = theirs.getByTestId("finding");
  await expect(written).toContainText("Стёрты передние колодки");
  await expect(written).toContainText(t("findings.state_new"));
  await expect(written).toContainText("Олег Смирнов");
  // A mechanic decides nothing.
  await expect(written.getByRole("button", { name: t("service.add_job"), exact: true })).toHaveCount(0);
  await expect(written.getByRole("button", { name: t("findings.edit"), exact: true })).toBeVisible();
  expect(await sideScroll(mechanic)).toBe(0);
  expect(await violations(mechanic)).toEqual([]);

  // The manager sees it on the board and in the list, and adds a work.
  for (const path of ["/dashboards?tab=service", "/service?tab=work"]) {
    await page.goto(`${s.base}${path}`);
    await expect(page.getByText(t("findings.board", { n: "1" }))).toBeVisible();
  }
  await page.goto(`${s.base}/service/operations/${made.id}`);
  const card = page.getByTestId("findings");
  const finding = card.getByTestId("finding").filter({ hasText: "Стёрты передние колодки" });
  const window = page.getByRole("dialog");
  const press = (name: string) => window.getByRole("button", { name, exact: true }).click();
  await finding.getByRole("button", { name: t("service.add_job"), exact: true }).click();
  await window.getByRole("combobox", { name: t("service.work"), exact: true }).selectOption(works[1]!);
  expect(await violations(page)).toEqual([]);
  await press(t("service.add"));
  await expect(window).toHaveCount(0);
  await expect(finding).toContainText(t("findings.state_in_work"));
  await expect(finding).toContainText(t("findings.job_in_work", { work: "Замена колодок" }));
  await expect(finding).toContainText(t("service.board_awaiting_client"));

  // The client sees the work, what was found and the photo — and declines.
  const url = new URL(baseURL ?? "http://localhost:5173");
  url.hostname = "cabinet.localhost";
  const cabinet = await browser.newContext({ ...context, baseURL: url.origin });
  const client = await cabinet.newPage();
  await linkedClient(page, client, s.cmp, s.client);
  const shown = client.getByTestId("approval-finding");
  await expect(shown).toContainText(t("cabinet.found", { text: "Стёрты передние колодки" }));
  const photo = shown.locator("img");
  await expect(photo).toHaveCount(1);
  await photo.scrollIntoViewIfNeeded();
  await expect.poll(() => photo.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
  expect(await violations(client)).toEqual([]);
  await client.getByRole("button", { name: t("cabinet.decline_position"), exact: true }).click();
  await expect(client.getByText(t("approvals.state_declined"))).toBeVisible();

  // Declined: the finding is not lost, it is put off.
  await page.reload();
  await expect(finding).toContainText(t("findings.state_deferred"));
  await expect(finding).toContainText(t("findings.job_declined", { work: "Замена колодок" }));

  await expect(page.getByTestId("service-job").nth(1)).toContainText(t("service.client_declined"));

  // Another one, not looked at before the end: it is said, the finish is not forbidden.
  await card.getByRole("button", { name: t("findings.add"), exact: true }).click();
  await window.getByLabel(t("findings.what")).fill("Люфт рулевой тяги");
  await window.getByRole("radio", { name: new RegExp(`^${t("findings.urgency_soon")}`) }).check();
  await press(t("common.save"));
  await expect(window).toHaveCount(0);
  [job] = (await read(made.id)).jobs;
  await ok(page, "POST", `${c}/service/jobs/${job!.id}/complete`, { expected_version: job!.version, actual_end: bangkokIso(-1, "12:00"), odometer: "10500" });
  await page.reload();
  const warned = page.getByText(t("findings.before_finish", { n: "1" }));
  await expect(warned).toBeVisible();
  const steering = card.getByTestId("finding").filter({ hasText: "Люфт рулевой тяги" });
  await steering.getByRole("button", { name: t("findings.defer"), exact: true }).click();
  await window.getByLabel(t("findings.defer_text")).fill("После праздников");
  await press(t("findings.defer"));
  await expect(window).toHaveCount(0);
  await expect(steering).toContainText("После праздников");
  await expect(warned).toHaveCount(0);
  await ok(page, "POST", `${c}/service/operations/${made.id}/finish`, { expected_version: (await read(made.id)).version });

  // The list over the vehicles; from it — a new service with the findings as the reason.
  await page.goto(`${s.base}/service`);
  const list = page.getByTestId("findings-list");
  await expect(list.getByRole("listitem")).toHaveCount(1);
  await expect(list).toContainText("Стёрты передние колодки");
  await expect(list).toContainText("Люфт рулевой тяги");
  expect(await violations(page)).toEqual([]);
  await list.getByRole("link", { name: t("service.arrange"), exact: true }).click();
  await expect(page.getByLabel(t("service.reason"))).toHaveValue("Стёрты передние колодки; Люфт рулевой тяги");

  // The intake reminds of both.
  await page.goto(`${s.base}/service`);
  await page.getByTestId("sub-bar").getByRole("button", { name: t("service.accept"), exact: true }).click();
  await window.getByLabel(t("service.intake_find")).fill("Yaris");
  await window.locator(".intake-found button").click();
  const reminder = window.getByTestId("intake-findings");
  await expect(reminder).toContainText(t("findings.intake_title"));
  await expect(reminder).toContainText("Стёрты передние колодки");
  await expect(reminder).toContainText("Люфт рулевой тяги");
  expect(await violations(page)).toEqual([]);

  // The urgent one warns as soon as the vehicle is chosen for a rental, and does not forbid.
  await page.goto(`${s.base}/rentals/new`);
  const warning = t("warnings.urgent_findings", { findings: "Стёрты передние колодки" });
  const vehicles = page.getByRole("combobox", { name: t("rentals.vehicle"), exact: true });
  await vehicles.selectOption(s.vehicle);
  await expect(page.getByText(warning)).toBeVisible();
  await expect(page.getByText("Люфт рулевой тяги")).toHaveCount(0);
  expect(await violations(page)).toEqual([]);

  const rental = (
    await ok(page, "POST", `${c}/bookings`, {
      vehicle_card_id: s.vehicle,
      client_id: s.client,
      tariff_id: s.tariff,
      issue_location_id: s.location,
      planned_start: bangkokIso(1, "10:00"),
      planned_end: bangkokIso(2, "10:00"),
      direct: true,
      without_inspection: true,
    })
  ).rental as { id: string };
  await page.goto(`${s.base}/rentals/new?booking=${rental.id}`);
  await expect(page.getByText(warning)).toBeVisible();

  // The card of the vehicle: the issue is forbidden by one press; the finding is closed and returned.
  await page.goto(`${s.base}/vehicles/${s.vehicle}?tab=service`);
  await finding.getByRole("button", { name: t("findings.forbid"), exact: true }).click();
  await expect(finding).toContainText(t("findings.forbidden"));
  await expect(steering.getByRole("button", { name: t("findings.forbid"), exact: true })).toHaveCount(0);
  const { restriction } = (await ok(page, "GET", `${c}/vehicles/${s.vehicle}`)).vehicle as { restriction: Record<string, unknown> };
  expect(restriction).toMatchObject({ comment: "Стёрты передние колодки", forbid_rental_issue: true, forbid_moves: false });
  await steering.getByRole("button", { name: t("findings.close"), exact: true }).click();
  await window.getByLabel(t("findings.close_text")).fill("Не подтвердилось");
  await press(t("findings.close"));
  await expect(window).toHaveCount(0);
  const over = card.getByText(t("findings.over", { n: "1" }));
  await expect(steering).toBeHidden();
  await over.click();
  await expect(steering).toContainText("Не подтвердилось");
  expect(await violations(page)).toEqual([]);
  await steering.getByRole("button", { name: t("findings.reopen"), exact: true }).click();
  await expect(over).toHaveCount(0);
  await expect(steering).toContainText(t("findings.state_new"));

  await page.setViewportSize({ width: 390, height: 844 });
  for (const path of [`/vehicles/${s.vehicle}?tab=service`, "/service"]) {
    await page.goto(`${s.base}${path}`);
    await expect(page.getByText("Люфт рулевой тяги").first()).toBeVisible();
    expect(await sideScroll(page)).toBe(0);
  }
});
