import { expect, test, type Page } from "@playwright/test";

import { bangkokIso, createCompany, ok, registerUser, uniqueEmail, waitForServer, type Company } from "../lib/api";
import { t } from "../lib/i18n";

// Customer's decision of 16.11.2026: when the only position of an order is cancelled, the order
// is offered to be cancelled with it, so an empty order does not stay forgotten. The offer is a
// switch, on by itself; switched off, the order stays open. Bookings are prepared through the
// API, the cancellation goes through the screen.
async function book(page: Page, s: Company, day: number) {
  return (
    await ok(page, "POST", `/c/${s.cmp}/bookings`, {
      vehicle_card_id: s.vehicle,
      tariff_id: s.tariff,
      client_id: s.client,
      issue_location_id: s.location,
      planned_start: bangkokIso(day, "10:00"),
      planned_end: bangkokIso(day + 1, "10:00"),
    })
  ).rental as { id: string; order_id: string };
}

async function cancel(page: Page, s: Company, rental: { id: string }, withOrder: boolean, number: number) {
  await page.goto(`${s.base}/rentals/${rental.id}`);
  await page.getByRole("button", { name: t("bookings.action_cancel"), exact: true }).click();
  const form = page.locator("form", { has: page.getByLabel(t("bookings.cancel_reason")) });
  await form.getByLabel(t("bookings.cancel_reason")).fill("клиент передумал");
  const offer = form.getByRole("switch", { name: t("orders.cancel_with", { number }) });
  await expect(offer).toBeChecked();
  if (!withOrder) await offer.uncheck();
  await form.getByRole("button", { name: t("bookings.cancel"), exact: true }).click();
  await expect(page.getByRole("heading", { level: 1 })).toContainText(t("rentals.state_cancelled"));
}

test("an order is cancelled with its only booking, or stays when the offer is switched off", async ({ page }) => {
  await waitForServer(page);
  await registerUser(page, uniqueEmail("cancel-with-order"), "Анна", "Петрова");
  const s = await createCompany(page);
  const first = await book(page, s, 1);
  const second = await book(page, s, 3);

  await cancel(page, s, first, true, 1);
  await page.goto(`${s.base}/orders/${first.order_id}`);
  await expect(page.getByRole("heading", { level: 1 })).toContainText(t("orders.state_cancelled"));

  await cancel(page, s, second, false, 2);
  await page.goto(`${s.base}/orders/${second.order_id}`);
  await expect(page.getByRole("heading", { level: 1 })).not.toContainText(t("orders.state_cancelled"));

  // The list of rentals and bookings: a third booking stays live. Cancelled ones are not
  // listed until they are switched on; the newest stands first, by the number of the order.
  await book(page, s, 5);
  await page.goto(`${s.base}/rentals`);
  // The arrow of the order stands after the name of the column: the name begins where the numbers
  // do (customer's remark of 19.12.2026, instead of that of 11.12.2026 — before the name).
  const orderHead = page.locator("thead th[aria-sort] button");
  await expect(orderHead.locator("svg.sort-arrow")).toHaveAttribute("data-direction", "down");
  expect(await orderHead.evaluate((el) => el.lastElementChild?.tagName.toLowerCase() === "svg" && el.lastChild === el.lastElementChild)).toBe(true);
  const rows = page.locator("table tbody tr");
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText("№ 3");
  // The cancelled ones are switched on by a switch and then stand among the rest; there is no
  // tab of them (customer's decision of 11.12.2026).
  const kindTab = (key: string) => page.locator(".tabs-bar").getByRole("button", { name: t(key), exact: true });
  await expect(kindTab("rentals.filter_cancelled")).toHaveCount(0);
  const cancelledSwitch = page.getByRole("switch", { name: t("rentals.filter_cancelled") });
  await cancelledSwitch.click();
  await expect(rows).toHaveCount(3);
  await expect(rows.first()).toContainText("№ 3");
  await expect(rows.last()).toContainText("№ 1");
  await cancelledSwitch.click();
  await expect(rows).toHaveCount(1);
  // Nothing but the search of the section stands in the line of the tabs of the section, at
  // its right end; the buttons that begin a record stand below that line (customer's decision
  // of 13.12.2026). The line of the filters has no search, and the list takes the whole width.
  const sectionTabs = (await page.locator(".tabs-bar").first().boundingBox())!;
  const filterLine = (await page.locator(".tabs-bar").nth(1).boundingBox())!;
  const sideAt = (await page.locator(".section-actions").boundingBox())!;
  const searchAt = (await page.getByRole("searchbox", { name: t("search.section_placeholder"), exact: true }).boundingBox())!;
  expect(searchAt.y).toBeGreaterThanOrEqual(sectionTabs.y - 1);
  expect(searchAt.y + searchAt.height).toBeLessThanOrEqual(sectionTabs.y + sectionTabs.height + 1);
  expect(Math.abs(searchAt.x + searchAt.width - (sectionTabs.x + sectionTabs.width))).toBeLessThan(2);
  await expect(page.locator(".tabs-bar").first().getByRole("link")).toHaveCount(0);
  expect(sideAt.y).toBeGreaterThanOrEqual(sectionTabs.y + sectionTabs.height - 1);
  expect(Math.abs(sideAt.x + sideAt.width - (sectionTabs.x + sectionTabs.width))).toBeLessThan(2);
  await expect(page.locator(".tabs-bar").nth(1).getByRole("searchbox")).toHaveCount(0);
  // In a section that searches itself the header has no search of the whole company
  // (customer's decision of 12.12.2026).
  await expect(page.locator(".topbar-search")).toHaveCount(0);
  expect(Math.abs((await page.locator("table").first().boundingBox())!.width - sectionTabs.width)).toBeLessThan(60);
  // The buttons stand beside the line of the filters, which ends before them.
  expect(filterLine.x + filterLine.width).toBeLessThan(sideAt.x);
  // There is no list of locations in the line of the filters: a column of locations is narrowed
  // from its heading (park.spec.ts); with one location there is nothing to choose from.
  await expect(page.locator(".tabs-bar").getByRole("combobox")).toHaveCount(0);
  await expect(page.locator("thead").getByRole("button", { name: t("rentals.issue_location"), exact: true })).toHaveCount(0);
  // A click on the heading of the number turns the order over.
  await cancelledSwitch.click();
  await page.getByRole("button", { name: new RegExp(`^${t("rentals.number_column")}`) }).click();
  await expect(rows.first()).toContainText("№ 1");
  await expect(rows.last()).toContainText("№ 3");
  await cancelledSwitch.click();
  // Rentals alone: the three are bookings, nothing is left.
  await page.getByRole("button", { name: t("rentals.filter_rentals"), exact: true }).click();
  await expect(rows).toHaveCount(0);
  await expect(page.getByText(t("rentals.none_found"))).toBeVisible();

  // The order left without positions is found among the orders and cancelled at once.
  await page.goto(`${s.base}/orders`);
  await expect(rows).toHaveCount(3);
  await page.getByRole("switch", { name: t("orders.filter_empty") }).check();
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText("№ 2");
  await page.getByLabel(t("orders.cancel_reason")).fill("нет позиций");
  await page.getByRole("button", { name: t("orders.cancel_empty", { count: 1 }), exact: true }).click();
  await expect(page.getByText(t("orders.none_empty"))).toBeVisible();
  await page.getByRole("switch", { name: t("orders.filter_empty") }).uncheck();
  await expect(rows.filter({ hasText: t("orders.state_cancelled") })).toHaveCount(2);

  // The list has no heading of its own; the filters stand at the top and «New order» opposite
  // them, at the right; only the list is scrolled (customer's remarks of 10.12.2026).
  await expect(page.getByRole("heading", { level: 1 })).not.toBeInViewport();
  const bar = (await page.getByTestId("orders-bar").boundingBox())!;
  const add = (await page.getByTestId("new-order").boundingBox())!;
  expect(add.x).toBeGreaterThan(bar.x + 400);
  expect(add.y).toBeGreaterThanOrEqual(bar.y - 2);
  expect(add.y + add.height).toBeLessThanOrEqual(bar.y + bar.height + 2);
  // The search of the section stands in the line of the tabs of the section, at its right end,
  // and the header has no search of the whole company (customer's decision of 13.12.2026).
  const financeTabs = page.locator(".tabs-bar").first();
  await expect(financeTabs.getByRole("searchbox", { name: t("search.section_placeholder"), exact: true })).toBeVisible();
  await expect(page.getByTestId("orders-bar").getByRole("searchbox")).toHaveCount(0);
  await expect(page.locator(".topbar-search")).toHaveCount(0);
  await page.goto(`${s.base}/finance`);
  await expect(page.locator(".tabs-bar").first().getByRole("searchbox", { name: t("search.section_placeholder"), exact: true })).toBeVisible();
  await expect(page.locator(".tabs-bar").first().getByRole("button", { name: t("payments.receive_title") })).toHaveCount(0);
  await expect(page.locator(".section-actions").getByRole("button", { name: t("payments.receive_title") })).toBeVisible();
  await page.goBack();
  await expect(page.getByTestId("orders-bar")).toBeVisible();
  // The debt is no tabs any more: the orders have the state of the payment in a column of its
  // own, and they are chosen in its head (customer's decisions of 20.12.2026).
  await expect(page.getByTestId("orders-bar").getByRole("group")).toHaveCount(1);
  // The only group there is the calendar of the days the orders were made on: alone until a
  // day is chosen; a chosen day narrows the list and is kept (customer's remark of 21.12.2026).
  const orderDays = page.getByTestId("orders-bar").getByRole("button", { name: t("period.choose"), exact: true });
  await expect(orderDays).toHaveAttribute("data-from", "");
  await orderDays.click();
  // The control stands at the left edge: the calendar opens to the right and is whole on the
  // screen (customer's remark of 22.12.2026).
  await expect(page.getByRole("dialog", { name: t("period.choose") })).toBeInViewport({ ratio: 1 });
  await page.getByRole("dialog", { name: t("period.choose") }).getByRole("button", { name: t("calendar.ok"), exact: true }).click();
  await expect(orderDays).not.toHaveAttribute("data-from", "");
  await expect(page.getByTestId("orders-window").locator("tbody tr")).toHaveCount(3);
  await page.getByTestId("orders-bar").getByRole("button", { name: t("period.back"), exact: true }).click();
  await expect(page.getByTestId("orders-window")).toHaveCount(0);
  await page.reload();
  await expect(orderDays).not.toHaveAttribute("data-from", "");
  await orderDays.click();
  await page.getByRole("dialog", { name: t("period.choose") }).getByRole("button", { name: t("calendar.reset"), exact: true }).click();
  await expect(orderDays).toHaveAttribute("data-from", "");
  // The sum is what is charged alone; an order with nothing charged has neither a sum nor a
  // state of the payment.
  await expect(page.getByTestId("orders-window").locator("tbody td[data-sum]")).toHaveText(["1000.00 THB", "", ""]);
  await expect(page.getByTestId("orders-window").locator("tbody td[data-pay]")).toHaveText([t("orders.pay_unpaid"), "", ""]);
  await expect(page.getByTestId("orders-window").locator('thead th[data-col="pay"]')).toContainText(t("orders.pay"));
  await expect(page.getByTestId("orders-window").locator("tbody td[data-pay]")).toHaveCount(3);
  // The heads are those of the list of the rentals (customer's remark of 20.12.2026): «№» with
  // the arrow — the last order first; pressed, the first one first; the day the order was made
  // orders the list too, and the arrow stands only at the column the list is ordered by.
  const ordersHead = page.getByTestId("orders-window").locator("thead");
  const numbers = page.getByTestId("orders-window").locator("tbody td.number-col");
  const numberSort = ordersHead.locator(".number-col .number-sort");
  await expect(numberSort).toHaveText(t("rentals.number_column"));
  await expect(ordersHead.locator(".sort-arrow")).toHaveCount(1);
  await expect(numbers).toHaveText(["№ 3", "№ 2", "№ 1"]);
  await numberSort.click();
  await expect(numbers).toHaveText(["№ 1", "№ 2", "№ 3"]);
  await ordersHead.getByRole("button", { name: t("orders.created"), exact: true }).click();
  await expect(ordersHead.locator(".number-col .sort-arrow")).toHaveCount(0);
  await expect(ordersHead.locator('th[data-col="created"] .sort-arrow')).toHaveCount(1);
  await expect(numbers).toHaveText(["№ 1", "№ 2", "№ 3"]);
  await ordersHead.getByRole("button", { name: t("orders.created"), exact: true }).click();
  await expect(numbers).toHaveText(["№ 3", "№ 2", "№ 1"]);
  await numberSort.click();
  // The state is chosen in its head, and the choice is kept for the next visit; one client and
  // one state of the payment — nothing to choose from, the heads are plain.
  await expect(ordersHead.locator('th[data-col="client"]').getByRole("button")).toHaveCount(0);
  await expect(ordersHead.locator('th[data-col="pay"]').getByRole("button")).toHaveCount(0);
  await ordersHead.getByRole("button", { name: t("orders.state"), exact: true }).click();
  await expect(page.locator(".head-pop").getByRole("checkbox")).toHaveCount(2);
  await page.locator(".head-pop").getByRole("checkbox", { name: t("orders.state_open"), exact: true }).check();
  await expect(numbers).toHaveText(["№ 3"]);
  // The choice is seen whole under a short list too.
  await expect(page.locator(".head-pop").getByRole("checkbox").last()).toBeInViewport({ ratio: 1 });
  await page.reload();
  await expect(numbers).toHaveText(["№ 3"]);
  await ordersHead.getByRole("button", { name: t("orders.state"), exact: true }).click();
  await page.locator(".head-pop").getByRole("button", { name: t("vehicles.filter_reset"), exact: true }).click();
  await page.keyboard.press("Escape");
  await expect(rows).toHaveCount(3);
  await expect(page.getByTestId("orders-window")).toBeVisible();
  // A new order is a window in the middle: an internal order or a client, who is found or added
  // right there; an order or a pre-order.
  // On a low screen the tabs and the filters stay where they are: the list alone is scrolled.
  // (The page itself is some pixels higher than any screen; the list adds nothing to that.)
  const over = () => page.evaluate(() => document.documentElement.scrollHeight - window.innerHeight);
  const usual = await over();
  await page.setViewportSize({ width: 1280, height: 470 });
  await page.waitForTimeout(300);
  const sizes = await page.evaluate(() => {
    const w = document.querySelector('[data-testid="orders-window"]')!;
    return { list: [w.scrollHeight, w.clientHeight], page: [document.documentElement.scrollHeight, window.innerHeight] };
  });
  expect(sizes.list[0]).toBeGreaterThan(sizes.list[1]);
  expect(await over()).toBeLessThanOrEqual(usual);
  await page.setViewportSize({ width: 1280, height: 720 });
  // The window is closed by its cross or by a press beside it.
  await page.getByTestId("new-order").click();
  // The cross stands outside the window, beside its corner (customer's remark of 10.12.2026).
  const cross = page.getByRole("dialog").getByRole("button", { name: t("common.cancel"), exact: true });
  const [crossBox, bodyBox] = [(await cross.boundingBox())!, (await page.locator("dialog .modal-body").boundingBox())!];
  expect(crossBox.x).toBeGreaterThanOrEqual(bodyBox.x + bodyBox.width);
  await cross.click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.getByTestId("new-order").click();
  await page.mouse.click(40, 600);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.getByTestId("new-order").click();
  const form = page.getByTestId("new-order-form");
  await expect(form.getByRole("checkbox", { name: t("orders.internal_order") })).toBeVisible();
  await expect(form.getByRole("button", { name: t("orders.create"), exact: true })).toBeDisabled();
  await form.getByRole("combobox", { name: t("rentals.find_client") }).fill("Нетакого");
  await expect(form.getByText(t("rentals.client_not_found"))).toBeVisible();
  await form.getByRole("button", { name: `+ ${t("rentals.new_client")}` }).click();
  await expect(page.getByRole("dialog").getByRole("heading", { name: t("clients.create_title") })).toHaveCount(1);
  await page.keyboard.press("Escape");
  await form.getByRole("combobox", { name: t("rentals.find_client") }).fill("Иван");
  await form.getByRole("button", { name: /Иван Петров ·/ }).click();
  await expect(form.getByRole("button", { name: t("rentals.change_client"), exact: true })).toBeVisible();
  await form.getByRole("button", { name: t("orders.save_preliminary"), exact: true }).click();
  await expect(page).toHaveURL(/\/orders\/[0-9a-f-]+$/);
  await expect(page.locator("main")).toContainText(t("orders.state_preliminary"));
});
