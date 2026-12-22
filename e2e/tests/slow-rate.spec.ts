import { expect, test } from "@playwright/test";

import { bangkokIso, createCompany, ok, registerUser, uniqueEmail, waitForServer } from "../lib/api";
import { t } from "../lib/i18n";

// Found on 17.11.2026 by tests on a loaded machine: while the rate of a payment in another
// currency was being loaded, the field of the amount was made anew when the rate came — what was
// being typed into it was lost and the focus went. The line is now drawn the same in every
// state. Here the rate comes late on purpose, in the middle of the typing.
test("the amount typed while the rate is being loaded is kept, and the focus stays", async ({ page }) => {
  await waitForServer(page);
  await registerUser(page, uniqueEmail("slow-rate"), "Анна", "Петрова");
  const s = await createCompany(page);
  const rental = (
    await ok(page, "POST", `/c/${s.cmp}/bookings`, {
      vehicle_card_id: s.vehicle,
      tariff_id: s.tariff,
      client_id: s.client,
      issue_location_id: s.location,
      planned_start: bangkokIso(1, "10:00"),
      planned_end: bangkokIso(2, "10:00"),
    })
  ).rental as { id: string };
  await ok(page, "POST", `/c/${s.cmp}/cash-accounts`, { name: "Bank USD", type: "cash", currency: "USD" });

  let asked = 0;
  await page.route("**/exchange-rates/suggestion**", async (route) => {
    asked += 1;
    await new Promise((done) => setTimeout(done, 1500));
    await route.continue();
  });
  await page.goto(`${s.base}/rentals/${rental.id}`);
  await page.getByRole("button", { name: t("payments.pay"), exact: true }).click();
  const payment = page.getByRole("dialog");
  const amount = payment.getByLabel(t("payments.amount", { currency: "USD" }));
  await amount.click();
  await amount.fill("");
  // Typed for about three seconds: the rate comes in the middle.
  await amount.pressSequentially("123456", { delay: 500 });
  expect(asked).toBeGreaterThan(0);
  await expect(payment.getByLabel(t("rates.rate"), { exact: true })).toBeVisible();
  await expect(amount).toHaveValue("123456");
  await expect(amount).toBeFocused();

  // A press on a head of the accounts puts them in the alphabet, the next press turns the list
  // over, and only that head carries the arrow; the choice of the currency of the common
  // balance looks a button (customer's remarks of 20 and 21.12.2026).
  await ok(page, "POST", `/c/${s.cmp}/cash-accounts`, { name: "Wallet THB", type: "bank", currency: "THB" });
  await page.goto(`${s.base}/finance?tab=accounts`);
  const accountRows = page.locator("section.card tbody tr");
  await expect(accountRows).toHaveCount(2);
  await expect(page.getByTestId("accounts-total").locator(".pick-button select")).toBeVisible();
  const heads = page.locator("section.card thead");
  await expect(heads.locator(".sort-arrow")).toHaveCount(0);
  const currencyHead = heads.getByRole("button", { name: t("cash.currency"), exact: true });
  await currencyHead.click();
  await expect(accountRows.first()).toContainText("Wallet THB");
  await currencyHead.click();
  await expect(accountRows.first()).toContainText("Bank USD");
  await heads.getByRole("button", { name: t("cash.name"), exact: true }).click();
  await expect(accountRows.first()).toContainText("Bank USD");
  await heads.getByRole("button", { name: t("cash.name"), exact: true }).click();
  await expect(accountRows.first()).toContainText("Wallet THB");
  await heads.getByRole("button", { name: t("cash.type"), exact: true }).click();
  await expect(accountRows.first()).toContainText(t("cash.type_bank"));
  await expect(heads.locator(".sort-arrow")).toHaveCount(1);
  await expect(page.locator(".head-pop")).toHaveCount(0);

  // «Records» opens the records of the account in a window over the list; the same address is
  // a page of its own. «To the archive» stands only while the account is being edited
  // (customer's remarks of 21.12.2026).
  const wallet = accountRows.filter({ hasText: "Wallet THB" });
  await expect(wallet.getByRole("button", { name: t("cash.archive"), exact: true })).toHaveCount(0);
  const recordsLink = wallet.getByRole("link", { name: t("money.open_records"), exact: true });
  const address = await recordsLink.getAttribute("href");
  await recordsLink.click();
  const opened = page.getByRole("dialog");
  await expect(opened.getByRole("heading", { name: "Wallet THB · THB" })).toBeVisible();
  await expect(opened).toContainText(`${t("money.balance")}: 0.00 THB`);
  await expect(page).toHaveURL(/finance\?tab=accounts$/);
  // The initial balance is offered only while the account has no records.
  await expect(opened.getByText(t("money.opening"), { exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(opened).toHaveCount(0);
  const walletId = (address ?? "").split("/").pop() ?? "";
  const articles = (await ok(page, "GET", `/c/${s.cmp}/finance-articles`)).articles as { id: string; kind: string; state: string }[];
  for (const [direction, kind] of [["in", "income"], ["out", "expense"]] as const) {
    await ok(page, "POST", `/c/${s.cmp}/money-records`, {
      direction,
      cash_account_id: walletId,
      amount: "500",
      currency: "THB",
      article_id: articles.find((a) => a.kind === kind && a.state === "active")?.id,
      location_id: null,
      note: "",
    });
  }
  await page.reload();
  // An account with money is not archived; the refusal goes when the editing is cancelled.
  const bank = accountRows.filter({ hasText: "Bank USD" });
  await ok(page, "POST", `/c/${s.cmp}/cash-accounts/${((await bank.getByRole("link").getAttribute("href")) ?? "").split("/").pop()}/opening`, {
    amount: "10",
    currency: "USD",
  });
  await page.reload();
  await bank.getByRole("button", { name: t("common.edit"), exact: true }).click();
  const refused = accountRows.filter({ has: page.getByRole("textbox", { name: t("cash.name"), exact: true }) });
  await refused.getByRole("button", { name: t("cash.archive"), exact: true }).click();
  await expect(refused.locator(".error")).toBeVisible();
  await refused.getByRole("button", { name: t("common.cancel"), exact: true }).click();
  await expect(bank.locator(".error")).toHaveCount(0);
  await wallet.getByRole("link", { name: t("money.open_records"), exact: true }).click();
  await expect(opened.locator("tbody tr")).toHaveCount(2);
  await expect(opened.getByText(t("money.opening"), { exact: true })).toHaveCount(0);
  // The window is wider than a usual wide one; «Document» is a button; what «Split» opens lies
  // under the line across the whole list.
  expect((await opened.boundingBox())?.width ?? 0).toBeGreaterThan(1000);
  await expect(opened.getByRole("button", { name: t("money.make_document"), exact: true })).toHaveCount(2);
  await opened.getByRole("button", { name: t("corrections.split_action"), exact: true }).click();
  await expect(page.locator(".modal-out-cross button")).toBeInViewport({ ratio: 1 });
  const splitForm = opened.locator("tr.record-form");
  await expect(splitForm).toBeVisible();
  expect((await splitForm.boundingBox())?.width ?? 0).toBeGreaterThan(900);
  const parts = splitForm.locator(".split-rows .row");
  expect((await parts.nth(0).boundingBox())?.y).toBe((await parts.nth(1).boundingBox())?.y);
  await splitForm.getByRole("button", { name: t("common.cancel"), exact: true }).click();
  // The reversal: the reason and its buttons in one line, the buttons at the right, the hint
  // under them (customer's remark of 21.12.2026).
  await opened.getByRole("button", { name: t("corrections.reverse"), exact: true }).first().click();
  const reverseForm = opened.locator("tr.record-form");
  const reason = await reverseForm.getByRole("textbox", { name: t("corrections.reason"), exact: true }).boundingBox();
  const submit = await reverseForm.getByRole("button", { name: t("corrections.reverse_submit"), exact: true }).boundingBox();
  const hint = await reverseForm.getByText(t("corrections.reverse_hint"), { exact: true }).boundingBox();
  expect(Math.abs((reason?.y ?? 0) + (reason?.height ?? 0) / 2 - (submit?.y ?? 0) - (submit?.height ?? 0) / 2)).toBeLessThan(4);
  expect(reason?.width ?? 0).toBeGreaterThan(500);
  expect(submit?.x ?? 0).toBeGreaterThan((reason?.x ?? 0) + (reason?.width ?? 0));
  expect(hint?.y ?? 0).toBeGreaterThan((reason?.y ?? 0) + (reason?.height ?? 0) - 1);
  await reverseForm.getByRole("button", { name: t("common.cancel"), exact: true }).click();
  // With no template «Document» says so in a small window in place of an empty choice.
  await opened.getByRole("button", { name: t("money.make_document"), exact: true }).first().click();
  const noTemplate = page.locator("dialog.modal-centered").filter({ hasText: t("documents.no_template_own") });
  await expect(noTemplate.getByRole("heading", { name: t("documents.no_template_title") })).toBeVisible();
  // «OK», then «To the templates»; the two stand in the middle of the window.
  const okBox = await noTemplate.getByRole("button", { name: t("calendar.ok"), exact: true }).boundingBox();
  const toBox = await noTemplate.getByRole("link", { name: t("documents.no_template_open"), exact: true }).boundingBox();
  const winBox = await noTemplate.boundingBox();
  expect(okBox?.x ?? 0).toBeLessThan(toBox?.x ?? 0);
  expect(Math.abs(((okBox?.x ?? 0) + (toBox?.x ?? 0) + (toBox?.width ?? 0)) / 2 - (winBox?.x ?? 0) - (winBox?.width ?? 0) / 2)).toBeLessThan(6);
  await noTemplate.getByRole("button", { name: t("calendar.ok"), exact: true }).click();
  await expect(noTemplate).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(opened).toHaveCount(0);
  await page.goto(address ?? "");
  await expect(page.getByRole("heading", { name: "Wallet THB · THB" })).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.getByRole("link", { name: t("money.close"), exact: true }).click();
  await wallet.getByRole("button", { name: t("common.edit"), exact: true }).click();
  // The name is a field now, the line is found by it.
  const edited = accountRows.filter({ has: page.getByRole("textbox", { name: t("cash.name"), exact: true }) });
  await expect(edited.getByRole("button", { name: t("cash.archive"), exact: true })).toBeVisible();
  // It is a button with its word and stands before «Save».
  await expect(edited.getByRole("button", { name: t("cash.archive"), exact: true })).toHaveText(t("cash.archive"));
  expect((await edited.getByRole("button", { name: t("cash.archive"), exact: true }).boundingBox())?.x ?? 0).toBeLessThan(
    (await edited.getByRole("button", { name: t("common.save"), exact: true }).boundingBox())?.x ?? 0,
  );
  await edited.getByRole("button", { name: t("cash.archive"), exact: true }).click();
  await expect(page.getByRole("button", { name: t("cash.archive"), exact: true })).toHaveCount(0);
  await expect(page.getByRole("textbox", { name: t("cash.name"), exact: true })).toHaveCount(0);

  // «Money»: the account and the article are chosen by buttons of the look of the currency of
  // the balance, one of each; after them stands the calendar of the days — alone until a day
  // is chosen; the chosen days are kept between the visits.
  await page.goto(`${s.base}/finance?tab=money`);
  const moneyBar = page.locator(".money-bar");
  const byAccount = moneyBar.locator(".pick-button").getByLabel(t("payments.account"), { exact: true });
  const byArticle = moneyBar.locator(".pick-button").getByLabel(t("money.article"), { exact: true });
  const days = moneyBar.getByRole("button", { name: t("period.choose"), exact: true });
  // The tab is «Payments» and the card of the list has no name of its own; nothing chosen —
  // the button is empty, and its list begins with a dash; the choices stand in the line of the
  // buttons of the section, and the list is scrolled under them.
  await expect(page.getByRole("tab", { name: t("money.tab_money"), exact: true })).toHaveAttribute("aria-selected", "true");
  await expect(page.locator("section.card h2")).toHaveCount(0);
  await expect(byAccount.locator("option").first()).toHaveText("—");
  await expect(byArticle.locator("option").first()).toHaveText("—");
  await expect(byAccount).toHaveClass(/unset/);
  const actionsBox = await page.locator(".section-actions").boundingBox();
  const barBox = await moneyBar.boundingBox();
  expect(Math.abs((actionsBox?.y ?? 0) + (actionsBox?.height ?? 0) / 2 - (barBox?.y ?? 0) - (barBox?.height ?? 0) / 2)).toBeLessThan(12);
  await expect(page.getByTestId("payments-window")).toBeVisible();
  // A button of the section opens its form in a window over the list, which stays.
  await page.locator(".section-actions").getByRole("button", { name: t("money.record_title"), exact: true }).click();
  const recordWindow = page.getByRole("dialog");
  await expect(recordWindow.getByRole("heading", { name: t("money.record_title") })).toHaveCount(1);
  await expect(page.getByTestId("payments-window")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(recordWindow).toHaveCount(0);
  await expect(page).not.toHaveURL(/do=/);
  await expect(moneyBar.locator('input[type="date"]')).toHaveCount(0);
  expect((await byAccount.boundingBox())?.x ?? 0).toBeLessThan((await byArticle.boundingBox())?.x ?? 0);
  expect((await byArticle.boundingBox())?.x ?? 0).toBeLessThan((await days.boundingBox())?.x ?? 0);
  const moneyRows = page.locator("section.card tbody tr");
  await expect(moneyRows).toHaveCount(3);
  await byAccount.selectOption({ label: "Bank USD" });
  await expect(moneyRows).toHaveCount(1);
  await expect(byAccount).not.toHaveClass(/unset/);
  await byAccount.selectOption({ label: "Wallet THB" });
  await expect(moneyRows).toHaveCount(2);
  await days.click();
  await page.getByRole("dialog", { name: t("period.choose") }).getByRole("button", { name: t("calendar.ok"), exact: true }).click();
  await expect(days).not.toHaveAttribute("data-from", "");
  const chosenDay = await days.getAttribute("data-from");
  await page.reload();
  await expect(moneyBar.getByRole("button", { name: t("period.choose"), exact: true })).toHaveAttribute("data-from", chosenDay ?? "");

  // «Change the link» of a payment: the order, the reason and the buttons stand in one line
  // (customer's remark of 21.12.2026).
  const third = (
    (await ok(page, "POST", `/c/${s.cmp}/cash-accounts`, { name: "Third THB", type: "cash", currency: "THB" })).cash_account as { id: string }
  ).id;
  const owed = ((await ok(page, "GET", `/c/${s.cmp}/orders`)).orders as { id: string; amounts: Record<string, { to_pay: string }> }[]).find(
    (o) => Number(o.amounts.THB?.to_pay ?? 0) > 0,
  );
  await ok(page, "POST", `/c/${s.cmp}/payments/cash`, {
    cash_account_id: third,
    client_id: s.client,
    amount: "100",
    currency: "THB",
    allocations: [{ order_id: owed?.id, amount: "100" }],
    deposits: [],
  });
  await page.reload();
  await byAccount.selectOption({ label: "Third THB" });
  await page.getByRole("button", { name: t("corrections.relink"), exact: true }).click();
  const relink = page.locator(".relink-line");
  const boxes = await Promise.all([
    relink.getByRole("combobox").boundingBox(),
    relink.getByRole("textbox", { name: t("corrections.reason"), exact: true }).boundingBox(),
    relink.getByRole("button", { name: t("common.save"), exact: true }).boundingBox(),
    relink.getByRole("button", { name: t("common.cancel"), exact: true }).boundingBox(),
  ]);
  const middles = boxes.map((b) => (b?.y ?? 0) + (b?.height ?? 0) / 2);
  expect(Math.max(...middles) - Math.min(...middles)).toBeLessThan(4);

  // «Settlements» are three tabs under the tabs — the clients, the counterparties and the
  // initial debts — one at a time; a counterparty is found by its name, as a client is; the
  // fields of the initial debt are short (customer's remarks of 22.12.2026).
  for (const [name, phone] of [["Garage North", "+66 81 111 0001"], ["Parts South", "+66 81 111 0002"]]) {
    await ok(page, "POST", `/c/${s.cmp}/counterparties`, { kind: "company", company_name: name, contacts: [{ kind: "phone", value: phone }] });
  }
  await page.goto(`${s.base}/finance?tab=settlements`);
  const subTabs = page.getByRole("group", { name: t("money.tab_settlements"), exact: true });
  await expect(subTabs.getByRole("button")).toHaveText([t("settlements.sub_clients"), t("settlements.sub_suppliers"), t("settlements.opening_title")]);
  await expect(page.locator("section.card h2")).toHaveCount(0);
  await expect(page.getByRole("combobox", { name: t("rentals.find_client") })).toBeVisible();
  await expect(page.getByRole("combobox", { name: t("settlements.counterparty"), exact: true })).toHaveCount(0);
  // The funds of a client are given back: what from and the account are chosen first, in short
  // buttons; then the amount, and for an account in another currency the rate and the amount in
  // its currency stand in the same line (customer's remarks of 22.12.2026).
  await ok(page, "POST", `/c/${s.cmp}/payments/cash`, { cash_account_id: third, client_id: s.client, amount: "700", currency: "THB", allocations: [], deposits: [] });
  await page.reload();
  await page.getByTestId("settlement-clients").getByRole("button").first().click();
  // «Close» stands right of the name, small; what the balance is made of is under the «i».
  const partyHead = page.locator(".party-head");
  const [nameBox, closeBox] = [(await partyHead.getByRole("heading").boundingBox())!, (await partyHead.getByRole("button", { name: t("money.close"), exact: true }).boundingBox())!];
  expect(closeBox.x).toBeGreaterThan(nameBox.x + nameBox.width - 1);
  expect(Math.abs(closeBox.y + closeBox.height / 2 - nameBox.y - nameBox.height / 2)).toBeLessThan(8);
  await expect(page.getByText(t("settlements.balance_hint"), { exact: true })).toBeHidden();
  const refundForm = page.locator("form", { has: page.getByRole("heading", { name: t("settlements.refund_title"), exact: true }) });
  const payFrom = refundForm.getByRole("combobox", { name: t("money.account"), exact: true });
  expect((await payFrom.boundingBox())?.width ?? 999).toBeLessThan(300);
  const sum = refundForm.getByRole("textbox", { name: t("payments.amount", { currency: "THB" }), exact: true });
  await expect(refundForm.getByRole("textbox", { name: t("rates.rate"), exact: true })).toHaveCount(0);
  await payFrom.selectOption({ label: "Bank USD · USD" });
  const rateBox = refundForm.getByRole("textbox", { name: t("rates.rate"), exact: true });
  const inUsd = refundForm.getByRole("textbox", { name: t("rates.equivalent", { currency: "USD" }), exact: true });
  await expect(inUsd).toBeVisible();
  const line = await Promise.all([sum, rateBox, inUsd].map((one) => one.boundingBox()));
  expect(Math.max(...line.map((b) => b?.y ?? 0)) - Math.min(...line.map((b) => b?.y ?? 0))).toBeLessThan(4);
  expect((await payFrom.boundingBox())?.y ?? 0).toBeLessThan(line[0]?.y ?? 0);
  expect(line[2]?.width ?? 999).toBeLessThan(300);
  await sum.fill("350");
  await subTabs.getByRole("button", { name: t("settlements.sub_suppliers"), exact: true }).click();
  await expect(page).toHaveURL(/sub=suppliers/);
  const finder = page.getByRole("combobox", { name: t("settlements.counterparty"), exact: true });
  await expect(page.getByRole("combobox", { name: t("rentals.find_client") })).toHaveCount(0);
  await finder.fill("north");
  const offered = page.locator("#counterparty-suggest").getByRole("button");
  await expect(offered).toHaveText(["Garage North"]);
  await offered.click();
  await expect(page.getByRole("heading", { name: "Garage North", exact: true })).toBeVisible();
  await subTabs.getByRole("button", { name: t("settlements.opening_title"), exact: true }).click();
  const partyPick = page.getByRole("combobox", { name: t("settlements.party"), exact: true });
  expect((await partyPick.boundingBox())?.width ?? 999).toBeLessThan(260);
  await partyPick.selectOption("counterparty");
  await page.getByRole("combobox", { name: t("settlements.counterparty"), exact: true }).fill("parts");
  await page.locator("#counterparty-suggest").getByRole("button", { name: "Parts South", exact: true }).click();
  await page.getByRole("combobox", { name: t("settlements.who_owes"), exact: true }).selectOption("company");
  await page.getByRole("textbox", { name: t("payments.amount", { currency: "" }).trim(), exact: true }).fill("250");
  // The arrow of a choice stands in its button, not apart from it.
  const partyBox = await partyPick.boundingBox();
  const partyFrame = await page.locator(".pick-button", { has: partyPick }).boundingBox();
  expect(Math.abs((partyFrame?.width ?? 0) - (partyBox?.width ?? 0))).toBeLessThan(2);
  // The button of the currency is as high as the fields of the amount and of the day beside it
  // (customer's remark of 22.12.2026).
  const heights = await Promise.all(
    [
      page.getByRole("combobox", { name: t("cash.currency"), exact: true }),
      page.getByRole("textbox", { name: t("payments.amount", { currency: "" }).trim(), exact: true }),
      page.getByLabel(t("settlements.as_of"), { exact: true }),
    ].map(async (one) => (await one.boundingBox())?.height ?? 0),
  );
  expect(Math.max(...heights) - Math.min(...heights)).toBeLessThan(3);
  await page.getByRole("button", { name: t("settlements.opening_submit"), exact: true }).click();
  await subTabs.getByRole("button", { name: t("settlements.sub_suppliers"), exact: true }).click();
  await expect(page.getByTestId("settlement-suppliers").locator("tbody tr")).toContainText(["Parts South"]);
});
