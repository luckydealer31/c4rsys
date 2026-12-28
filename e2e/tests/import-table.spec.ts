import { expect, test } from "@playwright/test";

import { violations } from "../lib/a11y";
import { ok, registerUser, uniqueEmail, waitForServer } from "../lib/api";
import { t } from "../lib/i18n";

// ТЗ § 25.9.4 (ordered on 28.12.2026): a table of another system with its own columns is loaded
// without being remade; the next one with the same columns takes the previous choice.
test("a table of another system is loaded by its own columns", async ({ page }) => {
  await waitForServer(page);
  await registerUser(page, uniqueEmail("tables"), "Анна", "Петрова");
  const company = (
    await ok(page, "POST", "/companies", { display_name: "Парк", timezone: "Asia/Bangkok", main_currency: "THB" })
  ).company as { public_id: string };
  const c = `/c/${company.public_id}`;
  await ok(page, "POST", `${c}/locations`, { name: "Пхукет" });
  const table = (rows: string[]) => ({
    name: "fleet.csv",
    mimeType: "text/csv",
    buffer: Buffer.from(["Марка, модель;Гос. номер;Пробег, км;КПП;Заметка механика", ...rows].join("\r\n")),
  });
  const file = page.getByLabel(t("warehouse.import_choose"));
  const check = page.getByRole("button", { name: t("imports.check_rows"), exact: true });

  await page.goto(`${c}/imports?kind=vehicles`);
  await file.setInputFiles(table(["Toyota Yaris;AA 1111;35 000;АКПП;ок", "Kia Rio;BB 2222;12 500;полуавтомат;"]));
  const column = (name: string) => page.getByRole("combobox", { name, exact: true });
  await expect(column("Марка, модель")).toHaveValue("make_model");
  await expect(column("Гос. номер")).toHaveValue("plate");
  await expect(column("Заметка механика")).toHaveValue("");
  // What is required and has no column is named, and nothing is checked before it is given.
  await expect(check).toBeDisabled();
  await expect(page.getByText(t("imports.missing", { fields: t("import_fields.relation") }))).toBeVisible();
  await page.getByLabel(`${t("import_fields.relation")} *`).selectOption("own");
  // A word the system does not know is matched here.
  await page.getByLabel(t("imports.value_unknown", { value: "полуавтомат" })).selectOption("robot");
  expect(await violations(page)).toEqual([]);
  await check.click();
  await expect(page.getByText(t("warehouse.import_ok"))).toHaveCount(2);
  await page.getByRole("button", { name: t("warehouse.import_post"), exact: true }).click();
  await expect(page.getByText(t("warehouse.import_counts", { loaded: 2, skipped: 0 })).first()).toBeVisible();
  expect(await violations(page)).toEqual([]);

  await file.setInputFiles(table(["Mazda 2;CC 3333;100;полуавтомат;"]));
  await expect(page.getByText(t("imports.columns_saved"))).toBeVisible();
  await check.click();
  await page.getByRole("button", { name: t("warehouse.import_post"), exact: true }).click();
  await expect(page.getByText(t("warehouse.import_counts", { loaded: 1, skipped: 0 })).first()).toBeVisible();
  const cards = (await ok(page, "GET", `${c}/vehicles`)).vehicles as { name: string }[];
  expect(cards.map((v) => v.name).sort()).toEqual(["Kia Rio BB 2222", "Mazda 2 CC 3333", "Toyota Yaris AA 1111"]);
});
