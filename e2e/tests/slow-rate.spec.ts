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
});
