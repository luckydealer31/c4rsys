import { expect, type Page } from "@playwright/test";

import { ok, uniqueEmail, type Company } from "./api";
import { mailCode } from "./docker";
import { t } from "./i18n";

// Customer's decisions of 23–24.11.2026 about the cards of one vehicle in a company: a vehicle
// added as managed that is kept as a client one gets no second card; the management is ended
// and a card is archived, shown in the archive and restored by small buttons with their own
// windows; two matching cards are merged by the company itself. It runs inside a scenario that
// has registered already: the hourly limit of registrations from one address stays as it is.
export async function ownershipScenario(page: Page, s: Company, email: string): Promise<void> {
  const earlier = (
    await ok(page, "POST", `/c/${s.cmp}/vehicles`, {
      name: "Client Forza",
      odometer_unit: "km",
      relation: "client",
      vehicle_type: "motorcycle",
      vin: "MLHNF0975S5339652",
    })
  ).vehicle as { id: string };

  await page.goto(`/c/${s.cmp}/vehicles/new`);
  const next = page.getByRole("button", { name: t("wizard.next"), exact: true });
  const skip = page.getByRole("button", { name: t("wizard.skip"), exact: true });
  await next.click();
  for (let i = 0; i < 3; i += 1) await skip.click();
  await page.getByRole("textbox", { name: /^VIN/ }).fill("mlhnf0975s5339652");
  await next.click();
  await skip.click();
  await page.getByRole("main").getByRole("textbox").first().fill("Managed Forza");
  await next.click();
  // The owner of a managed vehicle is an investor (customer's decision of 26.11.2026, in place
  // of the counterparty of 25.11.2026): a person or a company, chosen from the list or entered
  // anew; what is in the list already is shown while it is entered.
  await ok(page, "POST", `/c/${s.cmp}/investors`, {
    kind: "person",
    last_name: "Щукин",
    first_name: "Тимофей",
    middle_name: "Андреевич",
    contacts: [{ kind: "phone", value: "+66 81 555 0101" }],
  });
  await page.getByLabel(t("vehicles.owner_short_managed"), { exact: true }).check();
  const picker = page.getByTestId("owner-picker");
  // An investor is chosen from the list of the investors or added as a new one (customer's
  // remark of 26.11.2026): the fields of a new one appear after «New investor».
  const investor = picker.getByTestId("owner-investor");
  await expect(investor.locator("option", { hasText: "Щукин Тимофей Андреевич" })).toHaveCount(1);
  await expect(picker.getByLabel(t("vehicles.owner_last_name"))).toHaveCount(0);
  await investor.selectOption("new");
  const party = picker.getByTestId("owner-party");
  await party.selectOption("person");
  await expect(picker.getByLabel(t("vehicles.owner_last_name"))).toBeVisible();
  await expect(picker.getByLabel(t("vehicles.owner_middle_name"))).toBeVisible();
  await party.selectOption("company");
  await expect(picker.getByLabel(t("vehicles.owner_name_company"))).toBeVisible();
  await expect(picker.getByLabel(t("vehicles.owner_contact_person"))).toBeVisible();
  await party.selectOption("person");
  // No search of its own and no ID here: the matches come as the last name alone is typed
  // (customer's remark of 25.11.2026).
  await expect(picker.getByRole("textbox")).toHaveCount(5);
  await picker.getByLabel(t("vehicles.owner_last_name")).fill("Щукин");
  const matches = page.getByTestId("owner-matches");
  await expect(matches).toContainText("Щукин Тимофей Андреевич");
  await expect(matches).toContainText(t("clients.matched_last_name"));
  await matches.getByRole("button", { name: t("vehicles.owner_use_existing", { name: "Щукин Тимофей Андреевич" }) }).click();
  await expect(picker.getByRole("link", { name: "Щукин Тимофей Андреевич" })).toBeVisible();
  await expect(picker.getByLabel(t("vehicles.owner_last_name"))).toHaveCount(0);
  await next.click();
  await next.click();
  await page.getByRole("main").locator("select").first().selectOption(s.location);
  await page.getByRole("button", { name: t("vehicles.create"), exact: true }).click();

  const notice = page.getByTestId("was-client");
  await expect(notice).toContainText("Client Forza");
  await notice.getByRole("button", { name: t("vehicles.take_into_management_button"), exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/vehicles/${earlier.id}$`));
  await expect(page.getByRole("heading", { name: "Client Forza" })).toBeVisible();
  const card = (await ok(page, "GET", `/c/${s.cmp}/vehicles/${earlier.id}`)).vehicle as {
    relation: string;
    owner: { counterparty?: { name: string } };
  };
  expect(card.relation).toBe("managed");
  expect(card.owner.counterparty?.name).toBe("Щукин Тимофей Андреевич");
  // The owner in the card of the vehicle opens the card of the investor (customer's remark of
  // 26.11.2026).
  await expect(page.getByTestId("owner-card-link")).toHaveText("Щукин Тимофей Андреевич");
  await expect(page.getByTestId("owner-card-link")).toHaveAttribute("href", /\/clients\/investors\//);
  // The investors are a tab of their own, apart from the counterparties; the card of an investor
  // shows the vehicles he gave into the management (customer's decision of 26.11.2026).
  await page.goto(`/c/${s.cmp}/clients?tab=counterparties`);
  await expect(page.getByRole("tab", { name: t("clients.tab_investors"), exact: true })).toBeVisible();
  await expect(page.getByRole("main")).toContainText(t("counterparties.none"));
  await page.getByRole("tab", { name: t("clients.tab_investors"), exact: true }).click();
  await expect(page.getByRole("link", { name: t("investors.new_button"), exact: true })).toBeVisible();
  await page.getByRole("link", { name: /Щукин/ }).click();
  // The name opens the card in a window over the list (customer's decision of 31.12.2026); the
  // sign beside its title leads to the page of the card.
  await page.getByRole("link", { name: t("cards.open_page"), exact: true }).click();
  await expect(page).toHaveURL(/\/clients\/investors\//);
  const investorUrl = page.url();
  // The card: the data and the documents; the vehicles are a tab of their own, the link with
  // the profile is in «Settings → Access» (customer's decisions of 26.11.2026).
  await expect(page.getByRole("tab", { name: t("cards.tab_settings"), exact: true })).toBeVisible();
  await expect(page.getByRole("tab", { name: t("cards.tab_main"), exact: true })).toHaveAttribute("aria-selected", "true");
  await page.getByRole("tab", { name: t("cards.tab_vehicles"), exact: true }).click();
  await expect(page.getByTestId("investor-vehicles")).toContainText("Client Forza");
  // A vehicle named in the card of the investor opens in a window (customer's remark of
  // 02.01.2027); its page is behind the sign of the window.
  await page.getByTestId("investor-vehicles").getByRole("link", { name: "Client Forza" }).click();
  await page.getByTestId("vehicle-window").getByRole("link", { name: t("cards.open_page"), exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/vehicles/${earlier.id}`));
  // The ownership is a part of «History» of the card (customer's decision of 02.01.2027).
  await page.goto(`/c/${s.cmp}/vehicles/${earlier.id}?tab=history&part=ownership`);
  // The vehicle is under management, not the company's own: who owned it is not shown, and the
  // tab is named by what it holds (customer's decisions of 02.01.2027).
  await expect(page.getByRole("tab", { name: t("vehicles.history_relation"), exact: true })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("tab", { name: t("vehicles.history_ownership"), exact: true })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: t("vehicles.owners_title"), exact: true })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: t("vehicles.periods_title"), exact: true })).toBeVisible();
  await expect(page.getByRole("main")).not.toContainText(t("vehicles.duplicates_history_title"));
  await expect(page.getByRole("tab", { name: t("vehicles.card_history"), exact: true })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("tab", { name: t("vehicles.card_finance"), exact: true })).toBeVisible();
  for (const key of ["rentals", "moves", "changes"]) {
    await expect(page.getByRole("tab", { name: t(`vehicles.history_${key}`), exact: true })).toBeVisible();
  }
  // The actions with the relation stand in the settings, not in the history (customer's remark
  // of 24.11.2026); every action is a small button that asks what it needs in its own window.
  await expect(page.getByRole("button", { name: t("vehicles.end_management_button"), exact: true })).toHaveCount(0);
  await page.goto(`/c/${s.cmp}/vehicles/${earlier.id}?tab=settings&part=card`);
  await expect(page.getByRole("tab", { name: t("vehicles.settings_card"), exact: true })).toHaveAttribute("aria-selected", "true");
  // A managed vehicle offers the confirmation by the owner in «Access»; what is passed to the
  // owner is set only after the link is confirmed (customer's decision of 24.11.2026).
  await page.getByRole("tab", { name: t("vehicles.settings_access"), exact: true }).click();
  await expect(page.getByRole("main")).not.toContainText(t("vehicles.disclosure_title"));
  // The owner is named by his ID right here, and the request goes at once (customer's remark of
  // 25.11.2026).
  await page.getByLabel(t("owner_requests.lookup")).fill(uniqueEmail("owner"));
  await page.getByRole("button", { name: t("owner_requests.send"), exact: true }).click();
  await expect(page.getByRole("main")).toContainText(t("owner_requests.state_open"));
  await page.getByRole("tab", { name: t("vehicles.settings_card"), exact: true }).click();
  await page.getByRole("button", { name: t("vehicles.end_management_button"), exact: true }).click();
  const asking = page.getByRole("dialog");
  await asking.getByLabel(t("vehicles.lifecycle_reason")).fill("Owner took it back");
  await asking.getByRole("button", { name: t("vehicles.end_management_button"), exact: true }).click();
  await expect
    .poll(async () => ((await ok(page, "GET", `/c/${s.cmp}/vehicles/${earlier.id}`)).vehicle as { relation: string }).relation)
    .toBe("client");
  // What became of the card is told at once (customer's remark of 26.11.2026).
  await expect(page.getByTestId("management-ended")).toContainText(t("vehicles.ended_now_client"));
  // A client card: «Take into management» asks the location, the owner and the reason; «Delete» says the
  // card is moved to the archive and then asks the reason.
  await page.getByRole("button", { name: t("vehicles.take_into_management_button"), exact: true }).click();
  await expect(asking.getByLabel(t("vehicles.location"))).toBeVisible();
  // The owner — an investor — is named when the vehicle is taken (decision of 26.11.2026).
  await expect(asking.getByTestId("owner-picker")).toBeVisible();
  await expect(asking.getByTestId("owner-investor").locator("option", { hasText: "Щукин Тимофей Андреевич" })).toHaveCount(1);
  await expect(asking.getByLabel(t("vehicles.lifecycle_reason"))).toBeVisible();
  await asking.getByLabel(t("vehicles.location")).selectOption({ index: 1 });
  await asking.getByTestId("owner-investor").selectOption({ label: "Щукин Тимофей Андреевич" });
  await asking.getByLabel(t("vehicles.lifecycle_reason")).fill("Given back into the management");
  await asking.getByRole("button", { name: t("vehicles.take_into_management_button"), exact: true }).click();
  await expect
    .poll(async () => ((await ok(page, "GET", `/c/${s.cmp}/vehicles/${earlier.id}`)).vehicle as { relation: string }).relation)
    .toBe("managed");
  // The management of one vehicle is ended in the card of the investor as well, on the tab of
  // his vehicles (customer's decision of 27.11.2026).
  await page.goto(`${investorUrl.split("?")[0]}?tab=vehicles`);
  const given = page.getByTestId("investor-vehicles");
  await expect(given).toContainText("Client Forza");
  await given.getByRole("button", { name: t("vehicles.end_management_button"), exact: true }).click();
  await asking.getByLabel(t("vehicles.lifecycle_reason")).fill("Ended from the card of the investor");
  // The investor is a client already — one being with two roles (customer's decisions of
  // 28.11.2026): nothing is asked, the vehicle goes to the same client.
  await expect(asking.getByTestId("end-clients")).toHaveCount(0);
  const endNow = asking.getByRole("button", { name: t("vehicles.end_management_button"), exact: true });
  await expect(endNow).toBeEnabled();
  await endNow.click();
  await expect(page.getByTestId("investor-vehicle-ended")).toContainText("Client Forza");
  // The being has two roles: a switch at the right of the tabs changes the role, the tabs are
  // those of the chosen one (customer's decisions of 02.12.2026). The name stands above the tabs.
  const roles = page.getByTestId("role-switch");
  const role = (name: string) => roles.getByRole("button", { name: t(`persons.role_${name}`), exact: true });
  await expect(role("investor")).toHaveAttribute("aria-pressed", "true");
  await expect(role("client")).toHaveAttribute("aria-pressed", "false");
  await expect(page.getByTestId("person-head").getByRole("heading", { level: 1 })).toBeVisible();
  await page.getByRole("tab", { name: t("cards.tab_settings"), exact: true }).click();
  // A role is not added from the card (customer's decision of 03.12.2026): no such buttons.
  await expect(page.getByTestId("person-roles").getByRole("button", { name: /^\+ / })).toHaveCount(0);
  await expect(page.getByTestId("person-roles")).toBeVisible();
  // A tab every role has is kept when the role is changed; the card of the client opens in place.
  await role("client").click();
  await expect(page).toHaveURL(/\/clients\/[0-9a-f-]{36}\?tab=settings$/);
  await expect(role("client")).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("tab", { name: t("cards.tab_finance"), exact: true })).toBeVisible();
  await page.goto(`${investorUrl.split("?")[0]}?tab=vehicles`);
  // The vehicle is not the investor's any more: its owner became a client with the same data
  // (customer's decision of 27.11.2026).
  await expect(given).toContainText(t("investors.vehicles_none"));
  const passed = (await ok(page, "GET", `/c/${s.cmp}/vehicles/${earlier.id}`)).vehicle as {
    owner: { kind: string; client?: { name: string } };
  };
  expect(passed.owner.kind).toBe("client");
  expect(passed.owner.client?.name).toBe("Щукин Тимофей Андреевич");
  await expect
    .poll(async () => ((await ok(page, "GET", `/c/${s.cmp}/vehicles/${earlier.id}`)).vehicle as { relation: string }).relation)
    .toBe("client");
  await page.goto(`/c/${s.cmp}/vehicles/${earlier.id}?tab=settings&part=card`);
  await page.getByRole("button", { name: t("vehicles.delete_button"), exact: true }).click();
  await expect(asking).toContainText(t("vehicles.delete_is_archive"));
  await asking.getByRole("button", { name: t("vehicles.delete_ok"), exact: true }).click();
  await expect(asking.getByLabel(t("vehicles.location"))).toHaveCount(0);
  await asking.getByLabel(t("vehicles.lifecycle_reason")).fill("Not our client any more");
  await asking.getByRole("button", { name: t("vehicles.archive_confirm"), exact: true }).click();
  await expect
    .poll(async () => ((await ok(page, "GET", `/c/${s.cmp}/vehicles/${earlier.id}`)).vehicle as { state: string }).state)
    .toBe("archived");
  // The cards in the archive are not in the lists until asked for; then only they are shown
  // (customer's decision of 24.11.2026).
  await page.goto(`/c/${s.cmp}/vehicles?tab=client`);
  await expect(page.getByText(t("vehicles.none"), { exact: true })).toBeVisible();
  // The fleet and the client vehicles are tabs under the tabs of the section.
  await expect(page.getByRole("tab", { name: t("vehicles.tab_client"), exact: true })).toHaveAttribute("aria-selected", "true");
  // One button on the page puts both the tabs and the tabs under them in order (customer's
  // decision of 24.11.2026).
  const order = page.getByRole("button", { name: t("common.tabs_order"), exact: true });
  await expect(order).toHaveCount(1);
  await order.click();
  await expect(page.locator(".tabs.ordering")).toHaveCount(2);
  await page.getByRole("button", { name: t("common.tabs_order_done"), exact: true }).click();
  await expect(page.locator(".tabs.ordering")).toHaveCount(0);
  // The client vehicles have no kinds; in the column at the right of the list — a new vehicle
  // (customer's decisions of 07.12.2026); the archive is a tab beside them.
  await expect(page.getByTestId("garage-bar")).toHaveCount(0);
  // The only field to search by is the search of the section (customer's decision of 13.12.2026).
  await expect(page.locator(".page").getByRole("searchbox")).toHaveCount(1);
  const garageSide = page.getByTestId("garage-side");
  await expect(garageSide.getByRole("link", { name: t("vehicles.create_button") })).toBeVisible();
  await page.getByRole("tab", { name: t("vehicles.archive_switch"), exact: true }).click();
  // The archive alone is shown.
  await expect(page).toHaveURL(/tab=archive/);
  await expect(page.getByRole("link", { name: "Client Forza" })).toBeVisible();
  // A card is restored as what it was archived from, with no choice: a client one asks the
  // reason only.
  await page.getByRole("link", { name: "Client Forza" }).click();
  // The card opens in a window over the garage (customer's remark of 02.01.2027); its page is
  // behind the sign in the corner of the window.
  await page.getByRole("dialog").getByRole("link", { name: t("cards.open_page"), exact: true }).click();
  await expect(page).toHaveURL(/\/vehicles\/[0-9a-f-]{36}$/);
  await page.goto(`${page.url().split("?")[0]}?tab=settings&part=card`);
  await page.getByRole("button", { name: t("vehicles.restore_button"), exact: true }).click();
  await expect(asking.getByLabel(t("vehicles.relation"))).toHaveCount(0);
  await expect(asking.getByLabel(t("vehicles.location"))).toHaveCount(0);
  await asking.getByLabel(t("vehicles.lifecycle_reason")).fill("The client is back");
  await asking.getByRole("button", { name: t("vehicles.restore_button"), exact: true }).click();
  await expect
    .poll(async () => {
      const v = (await ok(page, "GET", `/c/${s.cmp}/vehicles/${earlier.id}`)).vehicle as { state: string; relation: string };
      return `${v.state} ${v.relation}`;
    })
    .toBe("active client");

  // Two cards of the company that match are merged by the company itself, from the conflict
  // shown in the card — the verification of c4rsys decides the matches between companies only
  // (customer's decision of 23.11.2026).
  const make = async (name: string, frame: string) =>
    (
      await ok(page, "POST", `/c/${s.cmp}/vehicles`, {
        name,
        location_id: s.location,
        odometer_unit: "km",
        relation: "managed",
        owner_kind: "organization",
        owner_name: "Owner Co",
        vehicle_type: "motorcycle",
        frame_number: frame,
      })
    ).vehicle as { id: string; version: number };
  const first = await make("Forza old", "MLHNF0975S5339652");
  // A second card of the same vehicle is not made by a creation: it appears when an identifier
  // of another card is corrected to the same value.
  const second = await make("Forza new", "MLHNF0000000000");
  await ok(page, "PUT", `/c/${s.cmp}/vehicles/${second.id}/details`, {
    expected_version: second.version,
    name: "Forza new",
    vehicle_type: "motorcycle",
    frame_number: "MLHNF0975S5339652",
  });

  await page.goto(`/c/${s.cmp}/vehicles/${first.id}`);
  const conflicts = page.locator(".card", { hasText: t("vehicles.conflicts_title") });
  await expect(conflicts).toContainText(t("vehicles.conflicts_hint_own"));
  await conflicts.getByRole("link", { name: t("vehicles.conflict_merge"), exact: true }).click();
  const merge = page.locator(".card", { hasText: t("vehicles.merge_title") });
  await merge.getByRole("radio").first().check();
  // The first card was made with its owner (customer's decision of 26.11.2026), the second one
  // came without: the owner of the merged card is chosen too.
  await merge.getByRole("radio", { name: /Owner Co/ }).check();
  const sentBefore = await mailCode(email);
  await merge.getByRole("button", { name: t("vehicles.merge_send_code"), exact: true }).click();
  await merge.getByLabel(t("vehicles.merge_code")).fill(await mailCode(email, sentBefore));
  await merge.getByLabel(t("vehicles.merge_reason")).fill("One bike");
  await merge.getByRole("button", { name: t("vehicles.merge_submit"), exact: true }).click();
  // The duplicate is merged into the main card and the conflict is closed.
  await expect(page.getByRole("main")).toContainText("«Forza new» → «Forza old»");
  const merged = (await ok(page, "GET", `/c/${s.cmp}/vehicles/${second.id}`)).vehicle as { state: string };
  expect(merged.state).toBe("merged");
  const main = (await ok(page, "GET", `/c/${s.cmp}/vehicles/${first.id}`)).vehicle as {
    identifier_conflicts: { open: boolean }[];
  };
  expect(main.identifier_conflicts.filter((c) => c.open)).toEqual([]);
  // A closed conflict leaves the main tab and stays in the history of the ownership.
  await page.goto(`/c/${s.cmp}/vehicles/${first.id}`);
  await expect(page.getByRole("heading", { name: "Forza old" })).toBeVisible();
  await expect(page.getByRole("main")).not.toContainText(t("vehicles.conflicts_title"));
  await page.goto(`/c/${s.cmp}/vehicles/${first.id}?tab=ownership`);
  // The closed conflict, the merge and the merged card stand in one block; a card without any
  // of them has no such block (customer's remark of 24.11.2026).
  const duplicates = page.locator("section.card", { hasText: t("vehicles.duplicates_history_title") });
  await expect(duplicates).toHaveCount(1);
  await expect(duplicates).toContainText(t("vehicles.conflicts_closed_title"));
  await expect(duplicates).toContainText(t("vehicles.merged_cards_title"));
  // The history of the merged card is unfolded by the wide chevrons under its line.
  await duplicates.getByRole("button", { name: t("vehicles.merged_show"), exact: true }).click();
  await expect(duplicates.getByRole("button", { name: t("vehicles.merged_hide"), exact: true })).toBeVisible();
  await duplicates.getByRole("button", { name: t("vehicles.merged_hide"), exact: true }).click();
  await expect(page.getByRole("heading", { name: t("vehicles.history_title"), exact: true })).toHaveCount(0);
  // The history holds records only: the merge is named there, and it is split in the settings.
  await expect(page.getByRole("main")).toContainText("«Forza new» → «Forza old»");
  await expect(page.getByRole("button", { name: t("vehicles.split_open"), exact: true })).toHaveCount(0);
  await page.goto(`/c/${s.cmp}/vehicles/${first.id}?tab=settings&part=card`);
  await expect(page.getByRole("button", { name: t("vehicles.split_open"), exact: true })).toBeVisible();
}
