import { expect, test } from "@playwright/test";

import { violations } from "../lib/a11y";
import { bangkokIso, createCompany, ok, registerUser, uniqueEmail, waitForServer } from "../lib/api";
import { t } from "../lib/i18n";

// Customer's decision of 25.12.2026: a vehicle is accepted by its plate — it is found with its
// client and earlier visits, or is entered with a new client in the same window.
test("a vehicle is accepted by its plate", async ({ page, browser, baseURL }) => {
  await waitForServer(page);
  await registerUser(page, uniqueEmail("intake"), "Анна", "Петрова");
  const s = await createCompany(page);
  const c = `/c/${s.cmp}`;
  await ok(page, "POST", `${c}/modules/service/connect`, { locations: [s.location] });
  const newPost = async (name: string) =>
    ((await ok(page, "POST", `${c}/service/posts`, { location_id: s.location, name })).post as { id: string }).id;
  const [lift, pit] = [await newPost("Подъёмник 1"), await newPost("Яма")];
  await ok(page, "POST", `${c}/service/works`, { name: "Замена масла", pricing: "fixed", price: "500" });

  const window = page.getByRole("dialog", { name: t("service.accept_title"), exact: true });
  const find = window.getByLabel(t("service.intake_find"));
  const press = (name: string) => window.getByRole("button", { name, exact: true }).click();
  const open = async (text: string) => {
    await page.goto(`${s.base}/service`);
    await page.getByTestId("sub-bar").getByRole("button", { name: t("service.accept"), exact: true }).click();
    await expect(find).toBeFocused();
    await find.fill(text);
  };

  // Nobody knows this plate: the vehicle and its client are entered here.
  await open("กข 1234");
  await expect(window.getByText(t("service.intake_none", { text: "กข 1234" }))).toBeVisible();
  await press(t("service.intake_new"));
  await expect(window.getByLabel(t("vehicles.plate_column"))).toHaveValue("กข 1234");
  const make = window.getByRole("combobox", { name: t("vehicles.make"), exact: true });
  const toyota = make.locator("option", { hasText: /^Toyota/ }).first();
  await expect(toyota).toBeAttached();
  await make.selectOption((await toyota.getAttribute("value")) ?? "");
  await window.getByRole("button", { name: t("rentals.new_client"), exact: true }).click();
  await window.getByLabel(t("vehicles.owner_last_name")).fill("Чайян");
  await window.getByLabel(t("vehicles.owner_first_name")).fill("Сомчай");
  await window.getByLabel(t("clients.contact_value_phone")).fill("+66811112222");
  await window.getByLabel(t("service.reason")).fill("Стук справа");
  await window.locator(".intake-works summary").click();
  await window.getByRole("checkbox", { name: /Замена масла/ }).check();
  await window.getByRole("combobox", { name: t("service.place"), exact: true }).selectOption(lift);
  expect(await violations(page)).toEqual([]);
  await press(t("service.accept"));
  await expect(page).toHaveURL(/\/service\/operations\/[0-9a-f-]{36}$/);
  await expect(page.getByText(t("service.state_accepted")).first()).toBeVisible();
  await expect(page.getByText("Toyota กข 1234").first()).toBeVisible();
  const id = page.url().split("/").pop()!;
  type Op = { version: number; vehicle_card_id: string; client_id: string; post_id: string; jobs: { id: string; version: number }[] };
  const first = (await ok(page, "GET", `${c}/service/operations/${id}`)).operation as Op;
  expect(first.post_id).toBe(lift);

  // It is not accepted a second time while it is here; its digits alone find it.
  await open("1234");
  const row = window.locator(".intake-found button");
  await expect(row).toHaveCount(1);
  await expect(row).toContainText("Сомчай Чайян");
  await expect(row).toContainText("+66811112222");
  await expect(row).toContainText("Уже в сервисе");
  expect(await violations(page)).toEqual([]);
  await row.click();
  await expect(window.getByRole("link", { name: t("service.schedule_open") })).toBeVisible();
  await expect(window.getByRole("button", { name: t("service.accept"), exact: true })).toHaveCount(0);

  // The works are done. The next time the client is known and only the reason is asked.
  const [job] = first.jobs;
  await ok(page, "POST", `${c}/service/jobs/${job!.id}/cancel`, { expected_version: job!.version, reason: "Не нужна" });
  const { version } = (await ok(page, "GET", `${c}/service/operations/${id}`)).operation as Op;
  await ok(page, "POST", `${c}/service/operations/${id}/finish`, { expected_version: version });
  await open("กข-1234");
  await expect(row).toContainText("Стук справа");
  // The whole plate and Enter are enough to choose it.
  await find.press("Enter");
  await expect(window.locator(".intake-visits li")).toHaveCount(1);
  await expect(window.getByText("Сомчай Чайян")).toBeVisible();
  await expect(window.getByLabel(t("service.reason"))).toBeFocused();
  await page.keyboard.type("Замена масла");
  await press(t("service.accept"));
  await expect(page).toHaveURL(new RegExp(`/service/operations/(?!${id})[0-9a-f-]{36}$`));
  const second = (await ok(page, "GET", `${c}/service/operations/${page.url().split("/").pop()}`)).operation as Op;
  expect([second.vehicle_card_id, second.client_id]).toEqual([first.vehicle_card_id, first.client_id]);

  // A vehicle with an appointment is accepted by it, on the post it was planned for.
  const planned = (
    await ok(page, "POST", `${c}/service/operations`, {
      vehicle_card_id: s.vehicle,
      location_id: s.location,
      client_id: s.client,
      reason: "Плановое ТО",
      work_ids: [],
      post_id: pit,
      planned_start: bangkokIso(1, "10:00"),
      planned_end: bangkokIso(1, "12:00"),
    })
  ).operation as { id: string };
  await open("yaris");
  await row.click();
  await expect(window.getByRole("radio", { checked: true })).toHaveAccessibleName(/Плановое ТО/);
  await expect(window.getByRole("combobox", { name: t("service.place"), exact: true })).toHaveValue(pit);
  expect(await violations(page)).toEqual([]);
  await press(t("service.accept"));
  await expect(page).toHaveURL(new RegExp(`/service/operations/${planned.id}$`));
  await expect(page.getByText(t("service.state_accepted")).first()).toBeVisible();

  // The service manager enters a new vehicle of a client by the starting set of rights, though
  // the garage does not let them create vehicles; without that right the window names it.
  const hired = async (role: string, name: string, more: Record<string, unknown>[]) => {
    const own = await browser.newContext({ baseURL, locale: "ru-RU", timezoneId: "Asia/Bangkok", ignoreHTTPSErrors: true });
    const staff = await own.newPage();
    await staff.goto("/");
    await registerUser(staff, uniqueEmail(role), "Олег", name);
    const me = (await ok(staff, "GET", "/me")).user as { public_id: string };
    const invitation = (
      await ok(page, "POST", `${c}/employees/invitations`, {
        target: me.public_id,
        position_name: "Менеджер сервиса",
        rights: [{ type: "set", set: "service_manager" }, ...more],
      })
    ).invitation as { id: string };
    await ok(staff, "POST", `/invitations/${invitation.id}/accept`);
    await staff.goto(`${s.base}/service`);
    await staff.getByTestId("sub-bar").getByRole("button", { name: t("service.accept"), exact: true }).click();
    const dialog = staff.getByRole("dialog");
    await dialog.getByLabel(t("service.intake_find")).fill("XX 77");
    return { own, staff, dialog, create: dialog.getByRole("button", { name: t("service.intake_new"), exact: true }) };
  };
  const manager = await hired("intake-manager", "Сервисный", []);
  await manager.create.click();
  await manager.dialog.getByLabel(t("rentals.find_client")).fill("Петров");
  await manager.dialog.getByRole("button", { name: /Иван Петров ·/ }).click();
  await manager.dialog.getByLabel(t("service.reason")).fill("Шумит");
  await manager.dialog.getByRole("button", { name: t("service.accept"), exact: true }).click();
  await expect(manager.staff).toHaveURL(/\/service\/operations\/[0-9a-f-]{36}$/);
  await manager.own.close();

  const limited = await hired("intake-limited", "Ограниченный", [{ type: "deny", permission: "service.client_vehicle" }]);
  await limited.dialog.getByLabel(t("service.intake_find")).fill("YY 88");
  await expect(
    limited.dialog.getByText(t("service.intake_new_no_right", { right: t("permissions.service_client_vehicle") })),
  ).toBeVisible();
  await expect(limited.create).toHaveCount(0);
  await limited.own.close();
});
