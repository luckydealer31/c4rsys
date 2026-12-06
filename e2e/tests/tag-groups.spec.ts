import { expect, test } from "@playwright/test";

import { createCompany, registerUser, uniqueEmail, waitForServer } from "../lib/api";
import { t } from "../lib/i18n";

// Customer's decisions of 17.11.2026: tags have groups. A group names the employees who make
// its tags and the kinds of records its tags are offered for; everybody sees the groups.
test("a group of tags names its makers and where its tags are offered", async ({ page }) => {
  await waitForServer(page);
  await registerUser(page, uniqueEmail("tag-groups"), "Анна", "Петрова");
  const s = await createCompany(page);
  const dialog = page.getByRole("dialog");
  const save = () => dialog.getByRole("button", { name: t("common.save"), exact: true }).click();

  // A group for the items of the warehouse, with an employee named in it.
  await page.goto(`${s.base}/company/tags`);
  await page.getByRole("button", { name: t("tags.group_new"), exact: true }).click();
  await dialog.getByLabel(t("tags.group_name")).fill("Категории запчастей");
  // The explanation under «i» is seen whole: inside the screen, not cut by the window.
  await dialog.getByRole("note").first().hover();
  const pop = dialog.locator(".info-pop");
  await expect(pop).toHaveText(t("tags.group_kinds_hint"));
  const box = await pop.boundingBox();
  const screen = page.viewportSize()!;
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(screen.width);
  expect(box!.y + box!.height).toBeLessThanOrEqual(screen.height);
  await page.mouse.move(0, 0);
  await expect(pop).toHaveCount(0);
  await dialog.getByRole("checkbox", { name: t("search.kind_item"), exact: true }).check();
  await dialog.getByRole("checkbox", { name: /Петрова/ }).check();
  // The look of the tags of the group (customer's decisions of 05–06.12.2026): the shape, the
  // outline and the filling are chosen apart; plainly filled, round and without an outline at first.
  // Each is chosen by ticks, one tick in a part: ticking another moves it (customer's decision
  // of 06.12.2026).
  await expect(dialog.getByTestId("group-style").getByRole("checkbox")).toHaveCount(6);
  await expect(dialog.getByTestId("group-shape").getByRole("checkbox")).toHaveCount(2);
  await expect(dialog.getByTestId("group-border").getByRole("checkbox")).toHaveCount(3);
  for (const [part, was, now] of [["style", "fill", "speckled"], ["shape", "round", "square"], ["border", "none", "dashed"]]) {
    const ticks = dialog.getByTestId(`group-${part}`);
    await expect(ticks.getByRole("checkbox", { name: t(`tags.${part}_${was}`), exact: true })).toBeChecked();
    await ticks.getByRole("checkbox", { name: t(`tags.${part}_${now}`), exact: true }).check();
    await expect(ticks.getByRole("checkbox", { checked: true })).toHaveCount(1);
  }
  await expect(dialog.getByTestId("group-look").locator(".tag-chip")).toHaveClass(/look-speckled/);
  await save();
  await expect(dialog).toHaveCount(0);
  const group = page.locator("section.tag-group", { hasText: "Категории запчастей" });
  await expect(group).toContainText(t("tags.group_where", { kinds: t("search.kind_item") }));
  await expect(group).toContainText("Петрова");

  // A tag made in the group, and one of no group.
  // One button makes every tag: its group is chosen in the form, the tile has no button of its
  // own (customer's decision of 06.12.2026).
  await expect(group.getByRole("button")).toHaveCount(1);
  await page.getByRole("button", { name: t("tags.new"), exact: true }).click();
  await dialog.getByLabel(t("tags.name")).fill("Тормоза");
  await expect(dialog.getByLabel(t("tags.group")).locator("option")).toHaveText([
    t("tags.new_personal"),
    "Категории запчастей",
    t("tags.no_group"),
  ]);
  await dialog.getByLabel(t("tags.group")).selectOption({ label: "Категории запчастей" });
  // The colours stand in two even rows of nine.
  const swatches = await dialog.locator(".tag-swatch").evaluateAll((all) => all.map((one) => Math.round(one.getBoundingClientRect().top)));
  expect(swatches).toHaveLength(18);
  expect(new Set(swatches.slice(0, 9)).size).toBe(1);
  expect(new Set(swatches.slice(9)).size).toBe(1);
  expect(swatches[9]).toBeGreaterThan(swatches[0]);
  await save();
  await expect(group.locator(".tag-rows li")).toHaveText([/Тормоза/]);
  await page.getByRole("button", { name: t("tags.new"), exact: true }).click();
  await dialog.getByLabel(t("tags.name")).fill("VIP");
  await dialog.getByLabel(t("tags.group")).selectOption({ label: t("tags.no_group") });
  await save();
  await expect(page.locator("section.card", { hasText: t("tags.no_group") }).locator(".tag-rows li")).toHaveText([/VIP/]);
  // The tag of the group is drawn in its look; the one of no group is filled.
  await expect(group.locator(".tag-chip")).toHaveClass(/look-speckled/);
  await expect(group.locator(".tag-chip")).toHaveClass(/shape-square/);
  await expect(group.locator(".tag-chip")).toHaveClass(/border-dashed/);
  // A tag of no group is not filled: an outline of its colour.
  const loose = page.locator("section.card", { hasText: t("tags.no_group") }).locator(".tag-chip");
  await expect(loose).not.toHaveClass(/look-/);
  await expect(loose).toHaveClass(/free/);
  // The tags of a group are changed in the window of the group, under its settings.
  await group.getByRole("button", { name: t("tags.group_edit_named", { group: "Категории запчастей" }), exact: true }).click();
  await expect(dialog.getByTestId("tag-manage").locator("li")).toHaveText([/Тормоза/]);
  await page.keyboard.press("Escape");

  // In the card of a vehicle the group is not offered: it is for the items.
  await page.goto(`${s.base}/vehicles/${s.vehicle}`);
  await page.getByRole("button", { name: t("tags.change"), exact: true }).click();
  await expect(dialog.getByRole("button", { name: "VIP", exact: true })).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Тормоза", exact: true })).toHaveCount(0);
  await page.keyboard.press("Escape");

  // Offered everywhere once nothing is marked for the group.
  await page.goto(`${s.base}/company/tags`);
  await group.getByRole("button", { name: t("tags.group_edit_named", { group: "Категории запчастей" }), exact: true }).click();
  await dialog.getByRole("checkbox", { name: t("search.kind_item"), exact: true }).uncheck();
  await save();
  await expect(group).toContainText(t("tags.group_where", { kinds: t("tags.group_everywhere") }));
  await page.goto(`${s.base}/vehicles/${s.vehicle}`);
  await page.getByRole("button", { name: t("tags.change"), exact: true }).click();
  await expect(dialog.getByRole("heading", { name: "Категории запчастей", exact: true })).toBeVisible();
  await dialog.getByRole("button", { name: "Тормоза", exact: true }).click();
  await save();
  await expect(page.locator(".tags-line .tag-chip")).toHaveText(["Тормоза"]);
  await expect(page.locator(".tags-line .tag-chip")).toHaveClass(/look-speckled/);

  // The group removed, its tag stays — without a group.
  await page.goto(`${s.base}/company/tags`);
  await group.getByRole("button", { name: t("tags.group_edit_named", { group: "Категории запчастей" }), exact: true }).click();
  await dialog.getByRole("button", { name: t("tags.group_remove"), exact: true }).click();
  // No group is left: the storage places are a list of the warehouse, not a group of tags
  // (customer's decision of 22.11.2026).
  await expect(page.locator("section.tag-group")).toHaveCount(0);
  await expect(page.locator(".tag-rows li")).toHaveCount(2);
});
