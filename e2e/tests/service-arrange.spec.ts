import { expect, test } from "@playwright/test";

import { violations } from "../lib/a11y";
import { bangkokIso, createCompany, ok, registerUser, uniqueEmail, waitForServer } from "../lib/api";
import { t } from "../lib/i18n";
import { sideScroll } from "../lib/mobile";

// Customer's decision of 25.12.2026: a service is made right from the list «Maintenance required».
test("a service is arranged from the list of due maintenance", async ({ page, browser, baseURL }) => {
  await waitForServer(page);
  await registerUser(page, uniqueEmail("arrange"), "Анна", "Петрова");
  const s = await createCompany(page);
  const c = `/c/${s.cmp}`;
  await ok(page, "POST", `${c}/modules/service/connect`, { locations: [s.location] });
  await ok(page, "POST", `${c}/service/posts`, { location_id: s.location, name: "Подъёмник 1" });
  for (const [name, system] of [["Масло, легковые", "engine_oil"], ["Масло, мото", "engine_oil"], ["Замена тормозной жидкости", "brake_fluid"]]) {
    await ok(page, "POST", `${c}/service/works`, { name, system_work: system, pricing: "fixed", price: "500" });
  }
  const day = (shift: number) => bangkokIso(shift, "00:00").slice(0, 10);
  const rule = (body: Record<string, unknown>) =>
    ok(page, "POST", `${c}/service/vehicles/${s.vehicle}/maintenance`, { interval_days: 365, ...body });
  await rule({ name: "Моторное масло", system_work: "engine_oil", next_due_on: day(-3) });
  await rule({ name: "Тормозная жидкость", system_work: "brake_fluid", next_due_on: day(5), remind_days: 14 });
  await rule({ name: "Смазка замков", system_work: "", next_due_on: day(-1) });

  const rows = page.getByTestId("due-row");
  const row = (name: string) => rows.filter({ hasText: name });
  const arrange = (name: string) => row(name).getByRole("button", { name: new RegExp(`^${t("service.arrange")}`) });
  const window = page.getByRole("dialog");
  const press = (key: string) => window.getByRole("button", { name: t(key), exact: true }).click();
  const box = (name: string) => window.getByRole("checkbox", { name: new RegExp(name) });

  await page.goto(`${s.base}/service?tab=work`);
  await expect(rows).toHaveCount(3);
  // What is only soon stands last.
  await expect(rows.last()).toContainText("Тормозная жидкость");
  expect(await violations(page)).toEqual([]);

  // The pressed rule and what is required already are chosen; the reason says them.
  await arrange("Моторное масло").click();
  await expect(box("Моторное масло")).toBeChecked();
  await expect(box("Смазка замков")).toBeChecked();
  await expect(box("Тормозная жидкость")).not.toBeChecked();
  await expect(window).toContainText(t("service.arrange_own_rule"));
  const reason = window.getByLabel(t("service.reason"));
  await expect(reason).toHaveValue(t("service.arrange_reason", { works: "Моторное масло, Смазка замков" }));
  await box("Смазка замков").uncheck();
  await expect(reason).toHaveValue(t("service.arrange_reason", { works: "Моторное масло" }));
  // Two works of the catalog fit the rule: the right one is picked.
  await window.getByRole("combobox", { name: t("service.work"), exact: true }).selectOption({ label: "Масло, легковые" });
  expect(await violations(page)).toEqual([]);
  await press("service.arrange");
  await expect(window).toHaveCount(0);

  // The employee stays in the list, and the row leads to the operation that was made.
  const state = t("service.state_planned").toLowerCase();
  const link = row("Моторное масло").getByRole("link", { name: t("service.arranged_as", { number: "1", state }), exact: true });
  await expect(link).toBeVisible();
  await expect(arrange("Моторное масло")).toHaveCount(0);

  // The next work of the same vehicle goes to that operation, not to a second one.
  await arrange("Тормозная жидкость").click();
  await expect(window.getByRole("radio", { name: new RegExp(t("service.arrange_to", { number: "1" })) })).toBeChecked();
  await expect(box("Смазка замков")).toBeDisabled();
  await press("service.arrange_add");
  await expect(window).toHaveCount(0);
  await expect(arrange("Тормозная жидкость")).toHaveCount(0);

  // A rule without a work of the catalog has an operation of its own, and the row knows it.
  await arrange("Смазка замков").click();
  await expect(window.getByRole("radio", { name: t("service.arrange_new"), exact: true })).toBeChecked();
  await press("service.arrange");
  await expect(window).toHaveCount(0);
  await expect(arrange("Смазка замков")).toHaveCount(0);
  await expect(row("Смазка замков").getByRole("link", { name: t("service.arranged_as", { number: "2", state }), exact: true })).toBeVisible();

  await link.click();
  await expect(page.getByRole("heading", { level: 1 })).toContainText(t("service.state_planned"));
  const works = page.getByTestId("service-job");
  await expect(works).toHaveCount(2);
  await expect(works.first()).toContainText("Масло, легковые");
  await expect(works.nth(1)).toContainText("Замена тормозной жидкости");
  await expect(page.getByTestId("service-facts")).toContainText(t("orders.internal_order"));

  // Who only sees the vehicles reads the list and makes nothing; the phone shows it whole.
  const own = await browser.newContext({ baseURL, locale: "ru-RU", timezoneId: "Asia/Bangkok", ignoreHTTPSErrors: true, viewport: { width: 390, height: 844 } });
  const seer = await own.newPage();
  await seer.goto("/");
  await registerUser(seer, uniqueEmail("arrange-seer"), "Олег", "Зритель");
  const me = (await ok(seer, "GET", "/me")).user as { public_id: string };
  const invitation = (
    await ok(page, "POST", `${c}/employees/invitations`, {
      target: me.public_id,
      position_name: "Диспетчер",
      rights: ["service.view", "vehicle.view"].map((permission) => ({ type: "grant", permission })),
    })
  ).invitation as { id: string };
  await ok(seer, "POST", `/invitations/${invitation.id}/accept`);
  await seer.goto(`${s.base}/service?tab=work`);
  await expect(seer.getByTestId("due-row")).toHaveCount(3);
  await expect(seer.getByTestId("due-row").getByRole("button")).toHaveCount(0);
  expect(await sideScroll(seer)).toBe(0);
  await own.close();
});
