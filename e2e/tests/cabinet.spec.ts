import { expect, test, type Page } from "@playwright/test";

import { bangkokIso, createCompany, newPassword, ok, registerUser, uniqueEmail, waitForServer } from "../lib/api";
import { mailCode } from "../lib/docker";
import { t } from "../lib/i18n";

// Audit item 41: the client in the personal cabinet (decision of 30.10.2026: its own domain with
// its own sign-in). The client registers on the cabinet domain, accepts the company's request
// to link the client card (§ 6.2) and sees the rental of that company in the history.

/** The cabinet domain of the stack: `cabinet.localhost` on the same port (C4R_CABINET_HOSTS). */
function cabinetUrl(base: string): string {
  const url = new URL(base);
  url.hostname = "cabinet.localhost";
  return url.origin;
}

async function registerInInterface(page: Page, email: string) {
  await page.goto("/register");
  await page.getByLabel(t("auth.email")).fill(email);
  await page.getByRole("button", { name: t("auth.get_code") }).click();
  await page.getByLabel(t("auth.code")).fill(await mailCode(email));
  await page.getByRole("button", { name: t("auth.confirm") }).click();
  await page.getByLabel(t("auth.new_password")).fill(newPassword());
  await page.getByRole("button", { name: t("auth.create_account") }).click();
  await page.getByRole("button", { name: t("auth.backup_done") }).click();
}

test("a client links the card in the cabinet and sees the rental", async ({ page, browser, baseURL }) => {
  await waitForServer(page);
  await registerUser(page, uniqueEmail("director"), "Анна", "Петрова");
  const s = await createCompany(page);
  await ok(page, "POST", `/c/${s.cmp}/rentals/issue`, {
    vehicle_card_id: s.vehicle,
    client_id: s.client,
    tariff_id: s.tariff,
    issue_location_id: s.location,
    actual_start: bangkokIso(-1, "10:00"),
    odometer: "10000",
    fuel: "8",
  });

  // The client: another browser on the cabinet domain.
  const cabinet = await browser.newContext({
    baseURL: cabinetUrl(baseURL ?? "http://localhost:5173"),
    locale: "ru-RU",
    timezoneId: "Asia/Bangkok",
    ignoreHTTPSErrors: true,
  });
  const client = await cabinet.newPage();
  const clientEmail = uniqueEmail("client");
  await registerInInterface(client, clientEmail);
  await client.goto("/");
  await expect(client.getByRole("heading", { level: 1 })).toHaveText(t("cabinet.companies"));
  await expect(client.getByText(t("cabinet.no_companies"))).toBeVisible();

  // The company asks to link its client card to this profile.
  await ok(page, "POST", `/c/${s.cmp}/profile-links`, { card_type: "client", card_id: s.client, target: clientEmail });

  await client.reload();
  const request = client.locator("section.card", { has: client.getByRole("heading", { name: "Тест Аренда" }) });
  await expect(request).toContainText(t("links.asks_client"));
  await request.getByRole("checkbox", { name: new RegExp(`^${t("links.field_email")}:`) }).check();
  await request.getByRole("button", { name: t("links.accept") }).click();

  // The company: the notification of the answer leads straight to the link in the card, where
  // each given value stands beside what the card holds now (customer's remark of 25.11.2026).
  // (The notifications are raised by the schedule, not run here: the address it leads to.)
  await page.goto(`${s.base}/clients/${s.client}?tab=main#profile-link`);
  const shared = page.getByTestId("profile-news");
  await expect(shared).toContainText(t("links.from_profile"));
  await expect(shared).toContainText(t("links.in_card"));
  // The email is not in the card yet; taken, it is not shown any more — and with nothing new
  // left there is no block (customer's decision of 04.12.2026).
  const email = shared.getByRole("row").filter({ hasText: t("links.field_email") });
  await email.getByRole("button", { name: t("links.apply") }).click();
  await expect(shared).toHaveCount(0);

  // The linked company and its history: the order with the rental of Toyota Yaris.
  // A company is one tile, whatever the number of its links; the links are inside (customer's
  // remark of 09.12.2026).
  const tiles = client.getByTestId("linked-companies").locator("a.company-tile");
  await expect(tiles).toHaveCount(1);
  await expect(tiles).toContainText(t("cabinet.role_client"));
  await client.getByRole("link", { name: /Тест Аренда/ }).click();
  await expect(client).toHaveURL(/\/companies\/[0-9a-f-]+$/);
  // What the person is for the company are tabs; here he is a client only (customer's decision
  // of 09.12.2026).
  await expect(client.getByTestId("company-roles").getByRole("button")).toHaveText([t("persons.role_client")]);
  await expect(client.getByTestId("company-links")).toContainText(/\d{2}\.\d{2}\.\d{4}/);
  // The fresh data of the profile are given by the person himself, from the page of the linked
  // company; the company does not ask for them (customer's decision of 26.11.2026).
  // The buttons are a block at the side of the page, and the links card does not take the whole
  // width (customer's remark of 09.12.2026).
  const side = (await client.getByTestId("company-actions").boundingBox())!;
  const linksBox = (await client.getByTestId("company-links").boundingBox())!;
  expect(side.x).toBeGreaterThan(linksBox.x + linksBox.width);
  await expect(client.getByTestId("company-actions").getByTestId("my-break-link")).toBeVisible();
  // Two plain buttons: «Break the link» over the line of the tabs, «Update the data» under it.
  const tabsBox = (await client.getByTestId("company-roles").boundingBox())!;
  const line = tabsBox.y + tabsBox.height;
  const breakBox = (await client.getByTestId("my-break-link").boundingBox())!;
  const giveBox = (await client.getByTestId("give-data").boundingBox())!;
  expect(breakBox.y + breakBox.height).toBeLessThanOrEqual(line);
  expect(giveBox.y).toBeGreaterThan(line);
  // … and at the same distance from it (customer's remark of 09.12.2026).
  expect(Math.abs(line - (breakBox.y + breakBox.height) - (giveBox.y - line))).toBeLessThanOrEqual(3);
  await expect(client.getByTestId("company-actions").locator(".card")).toHaveCount(0);
  await client.getByTestId("give-data").click();
  const giving = client.getByTestId("give-data-form");
  // A small window in the middle, with small buttons side by side (customer's remark of
  // 09.12.2026).
  const windowBox = (await client.locator("dialog.modal").boundingBox())!;
  expect(windowBox.width).toBeLessThanOrEqual(520);
  const [give, cancel] = [
    (await giving.getByRole("button", { name: t("data_requests.give") }).boundingBox())!,
    (await giving.getByRole("button", { name: t("common.cancel"), exact: true }).boundingBox())!,
  ];
  expect(Math.abs(give.y - cancel.y)).toBeLessThan(4);
  await giving.getByRole("checkbox", { name: new RegExp(`^${t("links.field_email")}:`) }).check();
  await giving.getByRole("button", { name: t("data_requests.give") }).click();
  await expect(client.getByText(t("data_requests.given"))).toBeVisible();
  await page.reload();
  // The same value given anew is nothing new: it is not shown.
  await expect(page.getByTestId("break-link")).toBeVisible();
  await expect(page.getByTestId("profile-news")).toHaveCount(0);
  // The company breaks a link for any reason, with a comment (customer's decisions of 03.12.2026): a
  // small link beside the state of the link, no choice of a reason.
  await expect(page.getByTestId("break-link").getByRole("button", { name: t("links.break_error") })).toBeVisible();
  await page.getByTestId("break-link").click();
  await expect(page.getByTestId("break-form").getByRole("combobox")).toHaveCount(0);
  // Only a link marked as a mistake takes the shown history back (decision of 03.12.2026).
  await expect(page.getByTestId("break-form").getByRole("checkbox", { name: t("links.break_mistake") })).not.toBeChecked();
  // A comment, then «Confirm»: without the comment the link cannot be broken; the
  // form warns that the link is not brought back by the company alone. «Cancel» leaves it.
  const breaking = page.getByTestId("break-form");
  await expect(breaking.getByRole("button", { name: t("links.break_yes") })).toBeDisabled();
  await breaking.getByLabel(t("links.revoke_reason")).fill("Проверка");
  await expect(page.getByTestId("break-confirm")).toContainText(t("links.break_confirm"));
  await expect(breaking.getByRole("button", { name: t("links.break_yes") })).toBeEnabled();
  await breaking.getByRole("button", { name: t("common.cancel") }).click();
  await expect(page.getByTestId("break-link")).toBeVisible();
  await expect(client.getByText(t("cabinet.order", { number: 1 }))).toBeVisible();
  await expect(client.getByText(`${t("cabinet.op_rental")}: Toyota Yaris`)).toBeVisible();

  // The company asks the person as the owner of a managed vehicle. The request waits in
  // «Requests» with a number on the menu, not on the page of the companies; the questions come
  // one after another, and «no» to the ownership makes the management «no» (customer's
  // decisions of 25.11.2026).
  const managed = (
    await ok(page, "POST", `/c/${s.cmp}/vehicles`, {
      name: "Honda Forza",
      relation: "managed",
      // A vehicle in the management is made with its owner (customer's decision of 26.11.2026).
      owner_kind: "organization",
      owner_name: "Owner Co",
      location_id: s.location,
      odometer_unit: "km",
      vehicle_type: "motorcycle",
      make_other: "Honda",
      model_other: "Forza 350",
    })
  ).vehicle as { id: string };
  await ok(page, "POST", `/c/${s.cmp}/vehicles/${managed.id}/owner-requests`, { owner_lookup: clientEmail });
  await client.goto("/");
  await expect(client.locator(".rail-count")).toHaveText("1");
  await expect(client.getByText(t("owner_requests.my_title"))).toHaveCount(0);
  await client.goto("/requests");
  // The linked companies are not repeated here: only what waits for an answer.
  await expect(client.getByText(t("links.linked_companies"))).toHaveCount(0);
  const asking = client.locator("section.card", { hasText: "Honda Forza 350" });
  await asking.getByRole("button", { name: t("owner_requests.answer"), exact: true }).click();
  // The person is a linked client already: the link is not asked; each question is a window of
  // its own.
  const window = client.getByRole("dialog");
  await expect(window.getByText(t("owner_requests.step_ownership", { vehicle: "Honda Forza 350" }))).toBeVisible();
  await expect(window).not.toContainText(t("owner_requests.step_link", { company: "Тест Аренда" }));
  // «No» to the ownership: the management is «no» by itself, and the answers go at once.
  await window.getByRole("button", { name: t("owner_requests.no"), exact: true }).click();
  await expect(client.getByRole("dialog")).toHaveCount(0);
  const result = client.locator("section.card", { hasText: "Honda Forza 350" });
  await expect(result).toContainText(t("owner_requests.result_management"));
  await expect(result.getByRole("button", { name: t("owner_requests.answer"), exact: true })).toHaveCount(0);
  await expect(client.locator(".rail-count")).toHaveCount(0);
  // The company sees the request in one line with the answers in a row (customer's remark of
  // 26.11.2026).
  await page.goto(`${s.base}/vehicles/${managed.id}?tab=settings&part=access`);
  await expect(page.getByTestId("owner-request")).toHaveCount(1);
  await expect(page.getByTestId("owner-request")).toContainText(t("owner_requests.question_ownership"));
  const history = (await ok(page, "GET", `/c/${s.cmp}/vehicles/${managed.id}/owner-requests`)).requests as {
    state: string;
    answers: { question: string; answer: boolean }[];
  }[];
  expect(history[0]!.state).toBe("complete");
  expect(Object.fromEntries(history[0]!.answers.map((a) => [a.question, a.answer]))).toEqual({
    link: true,
    ownership: false,
    management: false,
  });

  // The owner confirms the management (a new request, three «yes» through the API), then takes
  // his consent back in the garage: he is told of the rentals and the bookings, confirms, and
  // the company sees it on the card of the vehicle (customer's decisions of 26.11.2026).
  const again = (
    await ok(page, "POST", `/c/${s.cmp}/vehicles/${managed.id}/owner-requests`, { owner_lookup: clientEmail })
  ).request as { id: string };
  await ok(client, "POST", `/owner-requests/${again.id}/answer`, {
    answers: { link: true, ownership: true, management: true },
  });
  await client.goto("/garage");
  await client.getByRole("link", { name: /Honda/ }).first().click();
  await client.getByTestId("withdraw-consent").click();
  const withdrawing = client.getByTestId("withdraw-form");
  await expect(withdrawing).toContainText(t("cabinet.withdraw_load", { rentals: 0, bookings: 0 }));
  await withdrawing.getByLabel(t("cabinet.withdraw_comment")).fill("Продаю");
  await withdrawing.getByRole("button", { name: t("links.break_yes"), exact: true }).click();
  await expect(client.getByText(t("cabinet.manager_not_confirmed"))).toBeVisible();
  await expect(client.getByTestId("withdraw-consent")).toHaveCount(0);
  await page.goto(`${s.base}/vehicles/${managed.id}?tab=settings&part=access`);
  await expect(page.getByTestId("owner-withdrew-banner")).toBeVisible();
  await expect(page.getByTestId("owner-withdrew")).toBeVisible();
  // The popup of the bell (customer's decisions of 28.11.2026): a notification is marked as read
  // by the small button of its row, without opening it; an informational one — also when it is
  // opened from here, a warning is not. The notifications are put in place of the server's.
  const note = (id: string, kind: string) => ({
    id,
    company: { public_id: s.cmp, name: "Test" },
    location: null,
    kind,
    event: "vehicle.owner_withdrew",
    params: { vehicle: "Honda Forza" },
    object_type: "vehicle",
    object_id: managed.id,
    state: "done",
    created_at: "2026-11-27T10:00:00+00:00",
    last_at: "2026-11-27T10:00:00+00:00",
    repeats: 0,
    read: false,
  });
  const marked: string[][] = [];
  await page.route("**/api/notifications?*", (route) =>
    route.fulfill({ json: { notifications: [note("n-info", "info"), note("n-warning", "warning")] } }),
  );
  await page.route("**/api/notifications/read", (route) => {
    marked.push((route.request().postDataJSON() as { ids: string[] }).ids);
    return route.fulfill({ json: { marked: 1 } });
  });
  const bell = page.getByRole("button", { name: t("notifications.title") });
  await bell.click();
  const lines = page.getByTestId("bell-line");
  await expect(lines).toHaveCount(2);
  await lines.nth(1).getByRole("button", { name: t("notifications.mark_read"), exact: true }).click();
  await expect.poll(() => marked).toEqual([["n-warning"]]);
  await lines.nth(1).getByRole("link").click();
  await expect(page.getByRole("dialog", { name: t("notifications.title") })).toHaveCount(0);
  expect(marked).toEqual([["n-warning"]]);
  await bell.click();
  await lines.first().getByRole("link").click();
  await expect.poll(() => marked).toEqual([["n-warning"], ["n-info"]]);
  await page.unroute("**/api/notifications?*");
  await page.unroute("**/api/notifications/read");

  // The company interface is not served on the cabinet domain.
  await client.goto(`${s.base}/rentals`);
  await expect(client.getByRole("heading", { level: 1 })).toHaveText(t("cabinet.companies"));
  // The person breaks the link himself, in his cabinet (customer's decision of 03.12.2026). A
  // new request is started above, beside the state; while it waits, the data given through the
  // earlier link stay in the card (customer's remarks of 26.11.2026).
  await client.goto("/");
  await client.getByRole("link", { name: /Тест Аренда/ }).first().click();
  // The way back to the list of the companies is on the page (customer's remark of 09.12.2026).
  await client.getByRole("button", { name: t("common.back"), exact: true }).click();
  await expect(client.getByRole("heading", { level: 1 })).toHaveText(t("cabinet.companies"));
  await client.getByRole("link", { name: /Тест Аренда/ }).first().click();
  await client.getByTestId("my-break-link").click();
  await expect(client.getByTestId("my-break-form")).toContainText(t("cabinet.break_hint"));
  await client.getByTestId("my-break-form").getByRole("button", { name: t("links.break_yes"), exact: true }).click();
  await expect(client.getByText(t("cabinet.broken_hint"))).toBeVisible();
  // A link that is over shows its period, from — to.
  await expect(client.getByTestId("company-links")).toContainText(/\d{2}\.\d{2}\.\d{4}.* (по|to|ถึง) \d{2}\.\d{2}\.\d{4}/);
  // Each role keeps its own links and history on its own tab.
  const roles = client.getByTestId("company-roles").getByRole("button");
  if ((await roles.count()) > 1) {
    await roles.nth(1).click();
    await expect(roles.nth(1)).toHaveClass(/active/);
    await expect(client.getByTestId("company-links").locator("div")).toHaveCount(1);
    await expect(client.getByText(t("cabinet.not_client_hint"))).toBeVisible();
  }
  await cabinet.close();
  await page.goto(`${s.base}/clients/${s.client}?tab=main#profile-link`);
  const linkCard = page.locator("#profile-link");
  await expect(linkCard).toContainText(t("links.state_broken"));
  await expect(linkCard).toContainText(t("links.initiator_client"));
  await expect(page.getByTestId("profile-news")).toHaveCount(0);
  await page.getByTestId("start-link").click();
  await linkCard.getByRole("button", { name: t("links.send") }).click();
  await expect(linkCard).toContainText(t("links.state_pending"));
  await expect(page.getByTestId("earlier-link")).toContainText(t("links.earlier_title"));
});
