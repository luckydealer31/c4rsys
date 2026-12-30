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
  // over, and only that head carries the arrow (customer's remarks of 20 and 21.12.2026); the
  // common balance has no choice of a currency (customer's decision of 30.12.2026).
  await ok(page, "POST", `/c/${s.cmp}/cash-accounts`, { name: "Wallet THB", type: "bank", currency: "THB" });
  await page.goto(`${s.base}/finance?tab=accounts`);
  const accountRows = page.locator("section.card tbody tr");
  await expect(accountRows).toHaveCount(2);
  await expect(page.getByTestId("accounts-total").locator("select")).toHaveCount(0);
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
  // The pencil stands by the name, not at the end of the line; the balance stands by the
  // button of the records, and the name has the free width (customer's decision of 23.12.2026).
  const bankCells = bank.locator("td");
  await expect(bankCells.first().getByRole("button", { name: t("common.edit"), exact: true })).toHaveCount(1);
  await expect(bankCells.last().getByRole("button")).toHaveCount(0);
  const [nameCell, balanceCell, recordsBox] = [(await bankCells.nth(0).boundingBox())!, (await bankCells.nth(3).boundingBox())!, (await bank.getByRole("link", { name: t("money.open_records"), exact: true }).boundingBox())!];
  // The name has a half of the table; the records stand in the last column, after the balance.
  const tableBox = (await page.locator(".accounts-table").boundingBox())!;
  expect(Math.abs(nameCell.width - tableBox.width / 2)).toBeLessThan(8);
  expect(recordsBox.x).toBeGreaterThan(balanceCell.x + balanceCell.width - 1);
  // The pencil stands at the end of the column of the name; the balance is written from the
  // left, under its heading, in a wide column.
  const pencilBox = (await bankCells.first().getByRole("button", { name: t("common.edit"), exact: true }).boundingBox())!;
  expect(nameCell.x + nameCell.width - (pencilBox.x + pencilBox.width)).toBeLessThan(24);
  const balanceHead = (await page.locator(".accounts-table th").nth(3).boundingBox())!;
  expect(Math.abs(balanceHead.x - balanceCell.x)).toBeLessThan(2);
  expect(await bankCells.nth(3).evaluate((cell) => getComputedStyle(cell).textAlign)).toMatch(/left|start/);
  expect(await page.locator(".accounts-table th").nth(3).evaluate((cell) => getComputedStyle(cell).textAlign)).toMatch(/left|start/);
  expect(balanceCell.width).toBeGreaterThan(140);
  // The words of the line stand at one height.
  const [nameText, typeCell] = [(await bankCells.nth(0).locator("span").first().boundingBox())!, (await bankCells.nth(1).boundingBox())!];
  expect(Math.abs(nameText.y + nameText.height / 2 - typeCell.y - typeCell.height / 2)).toBeLessThan(4);
  const rowBefore = (await bank.boundingBox())!;
  const otherBefore = (await wallet.boundingBox())!;
  await bank.getByRole("button", { name: t("common.edit"), exact: true }).click();
  const refused = accountRows.filter({ has: page.getByRole("textbox", { name: t("cash.name"), exact: true }) });
  // The line does not grow when its name becomes a field, and the lines under it stay in place.
  expect(Math.abs((await refused.boundingBox())!.height - rowBefore.height)).toBeLessThan(1);
  expect(Math.abs((await wallet.boundingBox())!.y - otherBefore.y)).toBeLessThan(1);
  // «To the archive», «Save» and «Cancel» stand beside the field of the name.
  await expect(refused.locator("td").first().getByRole("button")).toHaveCount(3);
  // «Cancel» stands where the pencil stood; «Save» and «To the archive» stand left of it.
  const cancelBox = (await refused.getByRole("button", { name: t("common.cancel"), exact: true }).boundingBox())!;
  expect(Math.abs(cancelBox.x - pencilBox.x)).toBeLessThan(2);
  expect(Math.abs(cancelBox.y - pencilBox.y)).toBeLessThan(6);
  const saveBox = (await refused.getByRole("button", { name: t("common.save"), exact: true }).boundingBox())!;
  expect(saveBox.x).toBeLessThan(cancelBox.x);
  expect((await refused.getByRole("button", { name: t("cash.archive"), exact: true }).boundingBox())!.x).toBeLessThan(saveBox.x);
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
  // «Document» offers the templates of a record of an account, in the language of the interface;
  // the window of a card without a template is checked in `document-templates.spec.ts`.
  await opened.getByRole("button", { name: t("money.make_document"), exact: true }).first().click();
  const making = opened.locator(".card").filter({ has: page.getByRole("heading", { name: t("documents.make"), exact: true }) });
  await expect(making.locator("select").first().locator("option")).toHaveText(["—", "Квитанция о получении оплаты или залога", "Расписка о возврате оплаты или залога"]);
  await expect(making.locator("select").last()).toHaveValue("ru");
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
  // No choice of the line under the tabs is bold (customer's remark of 30.12.2026).
  for (const pick of [byAccount, byArticle]) expect(await pick.evaluate((el) => getComputedStyle(el).fontWeight)).toBe("400");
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
  // A choice whose words do not fit into its button shows them whole while the pointer is over
  // it; a choice seen whole shows nothing (customer's remark of 30.12.2026).
  const articleNames = await byArticle.locator("option").allTextContents();
  const longest = articleNames.reduce((a, b) => (b.length > a.length ? b : a));
  await byArticle.selectOption({ label: longest });
  await byArticle.hover();
  await expect(page.getByTestId("cut-tip")).toHaveText(longest.trim());
  await byAccount.hover();
  await expect(page.getByTestId("cut-tip")).toHaveCount(0);
  await byArticle.selectOption({ index: 0 });
  await byArticle.hover();
  await expect(page.getByTestId("cut-tip")).toHaveCount(0);
  // A button of the section opens its form in a window over the list, which stays.
  await page.locator(".section-actions").getByRole("button", { name: t("money.record_title"), exact: true }).click();
  const recordWindow = page.getByRole("dialog");
  await expect(recordWindow.getByRole("heading", { name: t("money.record_title") })).toHaveCount(1);
  await expect(page.getByTestId("payments-window")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(recordWindow).toHaveCount(0);
  await expect(page).not.toHaveURL(/do=/);
  // The forms of the three buttons (customer's remarks of 23.12.2026): the choices are buttons of
  // the common look in one line with the amount; the clients found are seen inside the window.
  const oneLine = async (boxes: ({ y: number } | null)[]) => {
    for (const box of boxes) expect(Math.abs((box?.y ?? -99) - (boxes[0]?.y ?? 0))).toBeLessThan(3);
  };
  const actions = page.locator(".section-actions");
  const win = page.getByRole("dialog");
  await actions.getByRole("button", { name: t("money.record_title"), exact: true }).click();
  await expect(win.locator("select")).toHaveCount(4);
  await expect(win.locator(".pick-button select")).toHaveCount(4);
  // Every list that drops opens as a short list of ours, drawn inside the window: a few lines
  // are seen, the rest is scrolled; the pointer or the keys choose (customer's decision of
  // 31.12.2026).
  const shortPick = win.getByRole("combobox", { name: t("money.article"), exact: true });
  const shortList = win.getByRole("listbox");
  const was = await shortPick.evaluate((el: HTMLSelectElement) => el.selectedIndex);
  await shortPick.click();
  await expect(shortList).toBeVisible();
  const shortBox = (await shortList.boundingBox())!;
  expect(shortBox.height).toBeLessThanOrEqual(240);
  expect(shortBox.y + shortBox.height).toBeLessThanOrEqual(720);
  await expect(shortList.getByRole("option")).toHaveCount(await shortPick.locator("option").count());
  const lastOption = shortList.getByRole("option").last();
  const lastText = (await lastOption.textContent())!;
  await lastOption.click();
  await expect(shortList).toHaveCount(0);
  expect(await shortPick.evaluate((el: HTMLSelectElement) => el.selectedOptions[0]?.text)).toBe(lastText);
  // The keys: an arrow opens the list, Escape closes it and leaves the window open.
  await shortPick.focus();
  await page.keyboard.press("ArrowDown");
  await expect(shortList).toBeVisible();
  await page.keyboard.press("Home");
  await page.keyboard.press("Enter");
  await expect(shortList).toHaveCount(0);
  expect(await shortPick.evaluate((el: HTMLSelectElement) => el.selectedIndex)).toBe(0);
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Escape");
  await expect(shortList).toHaveCount(0);
  await expect(win).toBeVisible();
  await shortPick.selectOption({ index: was });
  await expect(win.getByText(t("money.location_hint"), { exact: true })).toBeHidden();
  // The operation and the article by halves; under them the account, the amount and the
  // location by thirds; the note has a line of its own — every line as wide as the window.
  const box = async (role: "combobox" | "textbox", name: string | RegExp) =>
    (await win.getByRole(role, { name, exact: typeof name === "string" }).boundingBox())!;
  const [operation, article] = [await box("combobox", t("money.direction")), await box("combobox", t("money.article"))];
  const [account3, amount3, location3] = [await box("combobox", t("money.account")), await box("textbox", /USD|THB/), await box("combobox", new RegExp(t("money.location")))];
  const recordNote = await box("textbox", t("money.note"));
  await oneLine([operation, article]);
  await oneLine([account3, amount3, location3]);
  expect(account3.y).toBeGreaterThan(operation.y + 20);
  expect(recordNote.y).toBeGreaterThan(account3.y + 20);
  expect(Math.abs(operation.width - article.width)).toBeLessThan(2);
  for (const one of [amount3, location3]) expect(Math.abs(one.width - account3.width)).toBeLessThan(2);
  expect(account3.x).toBeLessThan(amount3.x);
  expect(amount3.x).toBeLessThan(location3.x);
  const lineEnd = recordNote.x + recordNote.width;
  expect(recordNote.width).toBeGreaterThan(500);
  for (const last of [article, location3]) expect(Math.abs(last.x + last.width - lineEnd)).toBeLessThan(2);
  await page.keyboard.press("Escape");
  // A transfer needs two active accounts.
  await ok(page, "POST", `/c/${s.cmp}/cash-accounts`, { name: "Safe THB", type: "cash", currency: "THB" });
  await page.reload();
  await actions.getByRole("button", { name: t("money.transfer_title"), exact: true }).click();
  await expect(win.locator("select")).toHaveCount(2);
  await expect(win.locator(".pick-button select")).toHaveCount(2);
  // Between accounts of different currencies the rate and the amount that arrives stand under
  // the amount, before the note.
  await win.getByRole("combobox", { name: t("money.transfer_from"), exact: true }).selectOption({ label: "Bank USD · USD" });
  await win.getByRole("combobox", { name: t("money.transfer_to"), exact: true }).selectOption({ label: "Safe THB · THB" });
  const transferRate = win.getByRole("textbox", { name: t("rates.rate"), exact: true });
  await expect(transferRate).toBeVisible();
  const arrives = win.getByRole("textbox", { name: t("rates.equivalent", { currency: "THB" }), exact: true });
  const [transferSent, transferRateBox, transferArrivesBox] = [(await win.getByRole("textbox", { name: t("payments.amount", { currency: "USD" }), exact: true }).boundingBox())!, (await transferRate.boundingBox())!, (await arrives.boundingBox())!];
  expect(Math.abs(transferArrivesBox.x - transferSent.x)).toBeLessThan(2);
  expect(transferRateBox.y).toBeGreaterThan(transferSent.y + 20);
  expect(transferRateBox.x).toBeLessThan(transferArrivesBox.x);
  // The note of a transfer keeps a line of its own.
  expect((await win.getByRole("textbox", { name: t("money.note"), exact: true }).boundingBox())?.width ?? 0).toBeGreaterThan(500);
  await page.keyboard.press("Escape");
  await actions.getByRole("button", { name: t("payments.receive_title"), exact: true }).click();
  await win.getByRole("combobox").fill("Петр");
  const found = win.locator(".suggest-list button").first();
  await expect(found).toBeVisible();
  await expect(found).toBeInViewport({ ratio: 1 });
  // The list lies over the window, which stays small: nothing covers the found client, and the
  // list is wider than its field.
  const [bodyBox, foundBox] = [(await win.locator(".modal-body").boundingBox())!, (await found.boundingBox())!];
  expect(bodyBox.height).toBeLessThan(260);
  expect(foundBox.width).toBeGreaterThan(280);
  expect(
    await page.evaluate(([x, y]) => Boolean(document.elementFromPoint(x, y)?.closest(".suggest-list")), [
      foundBox.x + foundBox.width / 2,
      foundBox.y + foundBox.height - 3,
    ]),
  ).toBe(true);
  await found.click();
  await expect(win.locator("select")).toHaveCount(2);
  await expect(win.locator(".pick-button select")).toHaveCount(2);
  await oneLine([
    await win.getByRole("combobox", { name: t("payments.order"), exact: true }).boundingBox(),
    await win.getByRole("combobox", { name: t("payments.account"), exact: true }).boundingBox(),
    await win.getByRole("textbox", { name: /USD|THB/ }).boundingBox(),
  ]);
  // An order charged in another currency: the amount goes to the line of the rate.
  const orderPick = win.getByRole("combobox", { name: t("payments.order"), exact: true });
  if ((await orderPick.locator("option").count()) > 1) {
    await orderPick.selectOption({ index: 1 });
    await win.getByRole("combobox", { name: t("payments.account"), exact: true }).selectOption({ label: "Bank USD · USD" });
    // The amount stays in the line of the order and the account; under the account and the
    // amount stand the rate and the amount in the currency of the order.
    const rateField = win.getByRole("textbox", { name: t("rates.rate"), exact: true });
    await expect(rateField).toBeVisible();
    const paid = win.getByRole("textbox", { name: t("payments.amount", { currency: "USD" }), exact: true });
    await oneLine([await orderPick.boundingBox(), await paid.boundingBox()]);
    const pairs = [
      [win.getByRole("combobox", { name: t("payments.account"), exact: true }), rateField],
      [paid, win.getByRole("textbox", { name: t("rates.equivalent", { currency: "THB" }), exact: true })],
    ];
    for (const [upper, lower] of pairs) {
      const [a, b] = [(await upper.boundingBox())!, (await lower.boundingBox())!];
      expect(Math.abs(a.x - b.x)).toBeLessThan(2);
      expect(Math.abs(a.width - b.width)).toBeLessThan(2);
      expect(b.y).toBeGreaterThan(a.y + 20);
    }
  }
  await page.keyboard.press("Escape");
  await expect(win).toHaveCount(0);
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
  // What «We owe» is made of and what a payment without a receipt is are under the «i».
  await expect(page.getByText(t("settlements.payable_hint"), { exact: true })).toBeHidden();
  await expect(page.getByText(t("settlements.link_hint"), { exact: true })).toBeHidden();
  // «We owe»: the name, the «i» and the figure, with no colon; the choices of the payment form
  // are short buttons of the common look, not fields across the page.
  const owe = page.locator("dl.facts dt", { hasText: t("settlements.payable") });
  await expect(owe).not.toContainText(":");
  const payForm = page.locator("form", { has: page.getByRole("heading", { name: t("settlements.supplier_payment_title") }) });
  await expect(payForm.locator("select")).toHaveCount(4);
  await expect(payForm.locator(".pick-button select")).toHaveCount(4);
  for (const box of await payForm.locator(".pick-button").all()) {
    expect((await box.boundingBox())!.width).toBeLessThan(320);
  }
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
      page.locator(".date-field"),
    ].map(async (one) => (await one.boundingBox())?.height ?? 0),
  );
  expect(Math.max(...heights) - Math.min(...heights)).toBeLessThan(3);
  // The day is chosen in the common calendar, not in the one of the browser (customer's remark
  // of 23.12.2026): the field opens it, «OK» sets the day and closes it.
  await expect(page.locator('input[type="date"]')).toHaveCount(0);
  const dayField = page.locator(".date-field");
  const dayButton = dayField.getByRole("button", { name: t("period.choose"), exact: true });
  await expect(dayButton.locator("svg")).toHaveCount(1);
  const dayBefore = await dayField.getAttribute("data-value");
  await dayButton.click();
  const dayWindow = page.getByRole("dialog", { name: t("period.choose") });
  await expect(dayWindow).toBeInViewport({ ratio: 1 });
  // The day of a debt is required: nothing to reset.
  await expect(dayWindow.getByRole("button", { name: t("calendar.reset"), exact: true })).toHaveCount(0);
  await dayWindow.getByRole("button", { name: t("calendar.ok"), exact: true }).click();
  await expect(dayWindow).toHaveCount(0);
  await expect(dayField).toHaveAttribute("data-value", dayBefore ?? "");
  // The day may be typed, too, as the language writes it.
  await dayField.getByRole("textbox").fill("05.12.2026");
  await expect(dayField).toHaveAttribute("data-value", "2026-12-05");
  await page.keyboard.press("Tab");
  await expect(dayField.getByRole("textbox")).toHaveValue("05.12.2026");
  await page.getByRole("button", { name: t("settlements.opening_submit"), exact: true }).click();
  await subTabs.getByRole("button", { name: t("settlements.sub_suppliers"), exact: true }).click();
  await expect(page.getByTestId("settlement-suppliers").locator("tbody tr")).toContainText(["Parts South"]);
});
