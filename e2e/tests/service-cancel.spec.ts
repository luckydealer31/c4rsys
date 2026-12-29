import { expect, test } from "@playwright/test";

import { violations } from "../lib/a11y";
import { createCompany, ok, registerUser, uniqueEmail, waitForServer } from "../lib/api";
import { t } from "../lib/i18n";

// Customer's decision of 11.11.2026: a service made by mistake is cancelled in its order also
// after it was started and completed, and the order can be cancelled then. The company and the
// completed service are prepared through the API; the cancellation goes through the screen.
test("a completed service is cancelled in its order", async ({ page }) => {
  await waitForServer(page);
  await registerUser(page, uniqueEmail("service-cancel"), "Анна", "Петрова");
  const s = await createCompany(page);
  const service = (
    (await ok(page, "POST", `/c/${s.cmp}/extra-services`, {
      name: "Мойка",
      pricing: "once",
      price: "300",
      currency: "THB",
      locations: "all",
      vehicles: [],
      tariffs: [],
    })).service as { id: string }
  ).id;
  let line = (
    await ok(page, "POST", `/c/${s.cmp}/service-lines`, {
      service_id: service,
      location_id: s.location,
      client_id: s.client,
    })
  ).line as { id: string; version: number; order_id: string };
  for (const action of ["start", "complete"]) {
    line = (
      await ok(page, "POST", `/c/${s.cmp}/service-lines/${line.id}/${action}`, { expected_version: line.version })
    ).line as typeof line;
  }

  await page.goto(`${s.base}/orders/${line.order_id}`);
  await page.getByRole("button", { name: t("services.settings"), exact: true }).click();
  await page.getByLabel(t("charges.cancel_reason"), { exact: true }).first().fill("по ошибке");
  // The service is the only position of its order: the order is offered to be cancelled with
  // it (decision of 16.11.2026), and is.
  await expect(page.getByRole("switch", { name: /№/ })).toBeChecked();
  await page.getByRole("button", { name: t("services.cancel"), exact: true }).click();
  await expect(page.getByText(t("services.state_cancelled")).first()).toBeVisible();
  await expect(page.getByText(t("orders.state_cancelled")).first()).toBeVisible();

  // The ordered services are filtered as the rentals are (decision of 17.11.2026): a cancelled
  // one is not listed until «Cancelled» is switched on; it was started, so it is a service,
  // not a booking.
  await page.goto(`${s.base}/rentals?tab=services`);
  const rows = page.locator("table tbody tr");
  await expect(page.getByText(t("rentals.none_found"))).toBeVisible();
  // The cancelled ones are switched on by a switch (customer's decision of 11.12.2026).
  const cancelledSwitch = page.getByRole("switch", { name: t("rentals.filter_cancelled") });
  await cancelledSwitch.click();
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText("№ 1");
  // The number opens the service in a window over the list, in the frame of the window of a
  // trip; its order opens from there in a window of its own (customer's remark of 18.12.2026).
  const servicesUrl = page.url();
  await rows.first().locator(".number-cell > a").click();
  const serviceWindow = page.getByRole("dialog");
  await expect(serviceWindow.locator(".page-head h2")).toHaveText(t("services.window_title", { number: 1 }));
  await expect(serviceWindow.locator(".page-head .badge")).toHaveText(t("services.state_cancelled"));
  await expect(serviceWindow.locator(".tabs button")).toHaveText([t("services.service")]);
  expect(page.url()).toBe(servicesUrl);
  // A service carries tags, in the line of the title (customer's decision of 19.12.2026).
  await expect(serviceWindow.locator(".page-head .head-tags .tag-add")).toBeVisible();
  // The order of the service is named by its number (customer's remark of 19.12.2026).
  await serviceWindow.getByRole("link", { name: t("bookings.order_number", { number: 1 }), exact: true }).click();
  const orderWindow = page.getByRole("dialog").last();
  await expect(orderWindow.locator(".page-head h2")).toContainText(`${t("orders.order")} №`);
  await expect(orderWindow.locator(".page-head .badge")).toHaveText(t("orders.state_cancelled"));
  await expect(orderWindow.locator(".tabs-bar .tabs button")).toHaveText([t("orders.order")]);
  // The tags stand in the line of the title, at its right edge (customer's remark of 19.12.2026).
  await expect(orderWindow.locator(".page-head .head-tags .tag-add")).toBeVisible();
  await expect(orderWindow.locator(".order-window .tags-line")).toHaveCount(0);
  await expect(orderWindow.getByTestId("order-tabs").getByRole("tab", { name: t("rentals.history") })).toHaveCount(0);
  expect(page.url()).toBe(servicesUrl);
  await orderWindow.locator(".page-head").getByRole("button", { name: t("rentals.history"), exact: true }).click();
  await expect(orderWindow.locator(".trip-journal tbody tr").first()).toBeVisible();
  await orderWindow.locator(".page-head").getByRole("button", { name: t("rentals.back_to_card"), exact: true }).click();
  await expect(orderWindow.locator(".order-window")).toBeVisible();
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  // The client of the service stands after the service (customer's remark of 12.12.2026).
  await expect(page.locator("table thead th").nth(2)).toHaveText(t("rentals.client"));
  await expect(rows.first().locator("td").nth(2)).toContainText("Петров");
  // What the list has besides — the rental of the service — is a column for whoever wants it
  // (customer's remark of 12.12.2026): not in sight until it is put on among the columns.
  const rentalHead = page.locator("table thead th", { hasText: t("rentals.rental") });
  await expect(rentalHead).toBeHidden();
  await page.getByRole("button", { name: t("columns.title"), exact: true }).click();
  const serviceColumns = page.getByRole("group", { name: t("columns.title") });
  await expect(serviceColumns.getByLabel(t("rentals.rental"), { exact: true })).not.toBeChecked();
  await serviceColumns.getByLabel(t("rentals.rental"), { exact: true }).check();
  await expect(rentalHead).toBeVisible();
  await serviceColumns.getByRole("button", { name: t("vehicles.filter_reset"), exact: true }).click();
  await expect(rentalHead).toBeHidden();
  await page.keyboard.press("Escape");
  await cancelledSwitch.click();
  await expect(rows).toHaveCount(0);
  await page.getByRole("button", { name: t("rentals.filter_services"), exact: true }).click();
  await expect(rows).toHaveCount(0);

  // Customer's decisions of 22.11.2026: goods leave the warehouse into a service that already
  // exists; without a work they go into the order of the service, and there they are linked to
  // a work and unlinked again — the same line of the order with the same price. The same
  // company serves: one more registration would pass the hourly limit of the server.
  await ok(page, "POST", `/c/${s.cmp}/modules/warehouse/connect`, { locations: [s.location] });
  await ok(page, "POST", `/c/${s.cmp}/modules/service/connect`, { locations: [s.location] });
  const locations = (await ok(page, "GET", `/c/${s.cmp}/locations`)).locations as {
    contexts: { id: string; type: string }[];
  }[];
  const context = locations.flatMap((l) => l.contexts).find((c) => c.type === "warehouse")!.id;
  const item = ((await ok(page, "POST", `/c/${s.cmp}/warehouse/items`, { name: "Фильтр", unit: "piece" })).item as { id: string }).id;
  const receipt = (
    await ok(page, "POST", `/c/${s.cmp}/warehouse/receipts`, {
      source: "purchase",
      context_id: context,
      lines: [{ item_id: item, quantity: 1, unit_cost: "200", sale_price: "350" }],
    })
  ).receipt as { id: string; version: number };
  await ok(page, "POST", `/c/${s.cmp}/warehouse/receipts/${receipt.id}/post`, { expected_version: receipt.version });
  const work = ((await ok(page, "POST", `/c/${s.cmp}/service/works`, { name: "Замена фильтра", pricing: "fixed", price: "500" })).work as { id: string }).id;
  const operation = (
    await ok(page, "POST", `/c/${s.cmp}/service/operations`, {
      vehicle_card_id: s.vehicle,
      location_id: s.location,
      reason: "Плановое обслуживание",
      client_id: s.client,
      work_ids: [work],
    })
  ).operation as { id: string };

  // «Service» has tabs of its own (customer's decisions of 13.12.2026 and 25.12.2026): the
  // service operations, the schedule of the posts, the catalogs and the settings; the search of
  // the section stands in the line of the tabs.
  await page.goto(`${s.base}/service`);
  const serviceTabs = page.locator(".tabs-bar").first();
  await expect(serviceTabs.getByRole("tab")).toHaveText(
    ["work", "zones", "my", "catalog", "settings"].map((key) => t(`service.tab_${key}`)),
  );
  await expect(serviceTabs.getByRole("searchbox", { name: t("search.section_placeholder"), exact: true })).toBeVisible();
  await expect(page.locator(".topbar-search")).toHaveCount(0);
  // The section opens on the working list (customer's decision of 26.12.2026): the vehicle, the
  // client, the reason with how the works go, the time and the state; the filters are those of
  // the operations in hand, the finished ones stand apart.
  const row = page.locator("table[data-cols=service_operations] tbody tr", { hasText: "Плановое обслуживание" });
  const filters = page.getByTestId("sub-bar").getByRole("group", { name: t("service.operations"), exact: true });
  const show = (key: string) => filters.getByRole("button", { name: t(`service.show_${key}`), exact: true }).click();
  await expect(filters.getByRole("button")).toHaveText(["current", "planned", "in_service", "finished"].map((key) => t(`service.show_${key}`)));
  await expect(page.locator(".vehicle-board")).toHaveCount(0);
  await expect(row).toContainText("Петров");
  await expect(row).toContainText(t("service.board_progress", { done: 0, total: 1 }));
  await expect(row).toContainText(t("service.state_planned"));
  const search = async (words: string) => {
    const field = page.getByRole("searchbox", { name: t("search.section_placeholder"), exact: true });
    await field.fill(words);
    await field.press("Enter");
  };
  await search("Петров");
  await expect(row).toHaveCount(1);
  await search("нет такой машины");
  await expect(row).toHaveCount(0);
  await expect(page.getByText(t("rentals.none_found"))).toBeVisible();
  await search("");
  await show("in_service");
  await expect(page).toHaveURL(/show=in_service/);
  await expect(row).toHaveCount(0);
  await show("planned");
  await expect(row).toHaveCount(1);

  // The vehicles by the state of their operation are a board of the dashboard «Service», over
  // its figures: a column for each state (customer's decisions of 23.12.2026 and 26.12.2026).
  await page.goto(`${s.base}/dashboards`);
  await page.getByTestId("sub-bar").getByRole("button", { name: t("reports.dashboard_service"), exact: true }).click();
  await expect(page).toHaveURL(/dashboards\?tab=service$/);
  const column = (state: string) => page.locator(`.board-column[data-state=${state}]`);
  await expect(page.locator(".board-column h3 span:first-child")).toHaveText(
    ["planned", "accepted", "in_progress", "works_done"].map((state) => t(`service.state_${state}`)),
  );
  await expect(page.getByRole("heading", { name: t("reports.service_figures"), exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: t("reports.metric_service_planned_today"), exact: true })).toBeVisible();
  expect(await violations(page)).toEqual([]);
  const boardCard = column("planned").locator(".board-card");
  await expect(boardCard).toHaveCount(1);
  await expect(boardCard).toContainText("Плановое обслуживание");
  await expect(boardCard).toContainText("Петров");
  await expect(boardCard).toContainText(t("service.board_progress", { done: 0, total: 1 }));
  await expect(boardCard).toContainText(t("service.board_sum", { sum: 500, currency: "THB" }));
  await search("Петров");
  await expect(boardCard).toHaveCount(1);
  await expect(page.getByText(t("rentals.none_found"))).toHaveCount(0);
  await search("нет такой машины");
  await expect(page.locator(".board-card")).toHaveCount(0);
  await search("");
  // A card opens its operation; the vehicle accepted there stands in the next column, and «Back»
  // returns to the same dashboard.
  await boardCard.click();
  await expect(page).toHaveURL(new RegExp(`/service/operations/${operation.id}$`));
  await page.getByRole("button", { name: t("service.accept"), exact: true }).click();
  await expect(page.getByRole("heading", { level: 1 })).toContainText(t("service.state_accepted"));
  await page.getByRole("button", { name: t("common.back"), exact: true }).click();
  await expect(page).toHaveURL(/dashboards\?tab=service$/);
  await expect(column("accepted").locator(".board-card")).toHaveCount(1);
  await expect(column("planned").locator(".board-card")).toHaveCount(0);
  // A figure leads to the list with its filter.
  await page
    .locator(".card", { has: page.getByRole("heading", { name: t("reports.metric_service_general_zone"), exact: true }) })
    .getByRole("link", { name: t("reports.open_list"), exact: true })
    .click();
  await expect(page).toHaveURL(/service\?tab=work&show=in_service$/);
  await expect(row).toContainText(t("service.state_accepted"));
  await show("finished");
  await expect(row).toHaveCount(0);
  await expect(page.getByText(t("service.no_operations"))).toBeVisible();
  await show("current");
  await expect(page).toHaveURL(/service\?tab=work$/);
  await expect(row).toHaveCount(1);
  await expect(page.getByText(t("service.general_zone"))).toHaveCount(0);
  // No heading on the screen; the button that begins an operation stands at the right, under
  // the search of the section; the operations are a table with headings and the columns of its
  // user (customer's decisions of 13.12.2026).
  expect((await page.getByRole("heading", { level: 1 }).boundingBox())!.width).toBeLessThan(3);
  const newOperation = (await page.locator(".section-actions").getByRole("link", { name: t("service.new_operation"), exact: true }).boundingBox())!;
  const serviceLine = (await serviceTabs.boundingBox())!;
  expect(newOperation.y).toBeGreaterThanOrEqual(serviceLine.y + serviceLine.height - 1);
  expect(Math.abs(newOperation.x + newOperation.width - (serviceLine.x + serviceLine.width))).toBeLessThan(2);
  await expect(page.locator("table[data-cols=service_operations] thead th").first()).toHaveText(t("rentals.number_column"));
  await expect(page.locator(".card > .cols-menu")).toBeVisible();
  // On a low screen the calendar of the planned start, at the bottom of the window of a new
  // operation, is shown whole: over the field when there is no room under it (customer's remark
  // of 29.12.2026).
  await page.setViewportSize({ width: 1280, height: 620 });
  await page.locator(".section-actions").getByRole("link", { name: t("service.new_operation"), exact: true }).click();
  const fresh = page.locator("dialog.modal");
  await fresh.getByRole("button", { name: t("moment.choose") }).first().click();
  const momentPop = fresh.locator(".period-pop");
  await expect(momentPop).toBeVisible();
  await expect
    .poll(() =>
      momentPop.evaluate((el) => {
        const box = el.getBoundingClientRect();
        return box.top >= 0 && box.bottom <= innerHeight && el.contains(document.elementFromPoint(box.left + 5, box.bottom - 5));
      }),
    )
    .toBe(true);
  // The window grows under the open calendar — the calendar follows its field and stays whole.
  await fresh.locator("textarea").first().evaluate((el) => {
    (el as HTMLElement).style.height = "20px";
  });
  await expect
    .poll(() =>
      momentPop.evaluate((el) => {
        const box = el.getBoundingClientRect();
        const field = el.parentElement!.getBoundingClientRect();
        return box.top >= 0 && box.bottom <= innerHeight && (Math.abs(box.bottom + 6 - field.top) < 2 || Math.abs(box.top - 6 - field.bottom) < 2);
      }),
    )
    .toBe(true);
  await fresh.getByRole("button", { name: t("moment.choose") }).first().click();
  await expect(momentPop).toHaveCount(0);
  await page.goto(page.url());
  await page.setViewportSize({ width: 1280, height: 720 });
  await serviceTabs.getByRole("tab", { name: t("service.tab_zones"), exact: true }).click();
  await expect(page.getByText(t("service.general_zone")).first()).toBeVisible();
  await expect(filters).toHaveCount(0);
  await serviceTabs.getByRole("tab", { name: t("service.tab_catalog"), exact: true }).click();
  await expect(page.locator(".list-link", { hasText: "Замена фильтра" })).toBeVisible();
  const serviceSearch = serviceTabs.getByRole("searchbox", { name: t("search.section_placeholder"), exact: true });
  await serviceSearch.fill("нет такой работы");
  await serviceSearch.press("Enter");
  await expect(page.locator(".list-link", { hasText: "Замена фильтра" })).toHaveCount(0);
  // The old address of the catalog opens the tab.
  await page.goto(`${s.base}/service/works`);
  await expect(page).toHaveURL(/\/service\?tab=catalog$/);

  await page.goto(`${s.base}/warehouse/stock/${item}`);
  await page.getByRole("checkbox", { name: t("stock.mark_all"), exact: true }).check();
  await page.locator(".units-bar").getByRole("button", { name: t("send.to_service"), exact: true }).click();
  const toService = page.getByRole("dialog", { name: t("send.to_service") });
  await toService.locator(".pick-list").getByRole("button").first().click();
  await expect(toService.getByRole("button", { name: "Замена фильтра", exact: true })).toBeVisible();
  await toService.getByRole("button", { name: t("send.without_work"), exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/service/operations/${operation.id}$`));

  const free = page.locator(".free-goods");
  await expect(free).toContainText("Фильтр");
  await expect(free).toContainText("350.00");
  await free.getByRole("combobox", { name: t("goods.work") }).selectOption({ label: "Замена фильтра" });
  await free.getByRole("button", { name: t("goods.link"), exact: true }).click();
  const linked = page.locator(".job-goods");
  await expect(linked).toContainText("Фильтр");
  await expect(linked).toContainText("350.00");
  await expect(free).toHaveCount(0);
  await linked.getByRole("button", { name: t("goods.unlink"), exact: true }).click();
  await expect(page.locator(".free-goods")).toContainText("Фильтр");
  await expect(linked).toHaveCount(0);
});
