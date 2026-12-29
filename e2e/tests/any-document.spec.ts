import { expect, test, type Page } from "@playwright/test";

import { violations } from "../lib/a11y";
import { createCompany, ok, registerUser, uniqueEmail, waitForServer } from "../lib/api";
import { t } from "../lib/i18n";

// Customer's decision of 29.12.2026: the data are taken from any document in the form that needs
// them; of several people the employee chooses one; a copy is kept only by a choice. The outer
// service is not connected here: its answer is put in its place.

const person = (role: string, last_name: string, phone: string) => ({
  role,
  kind: "person",
  card: { last_name, first_name: "Иван", middle_name: "", birth_date: "1985-06-07", registration_address: "" },
  contacts: [{ kind: "phone", value: phone }],
  checks: [],
});
const VEHICLE = {
  ...Object.fromEntries(
    [
      "body_number", "chassis_number", "frame_number", "engine_number", "color", "body_type", "fuel_type", "transmission",
      "drive", "power_kw", "vehicle_category", "eco_class", "type_approval", "special_marks", "plate_region", "plate_country",
      "owner_name", "owner_kind", "owner_last_name", "owner_first_name", "owner_middle_name", "owner_address", "passport_number",
      "paper_issued_by", "vin",
    ].map((key) => [key, ""]),
  ),
  vehicle_type: "passenger_car", make: "Vymysel", model: "One", year: 2018, plate: "А123ВС196",
  engine_volume_cc: null, power_hp: null, seats: null, doors: null, curb_weight_kg: null, gross_weight_kg: null,
  make_code: null, model_code: null, catalog_type: null, paper_keepable: true, checks: [],
  paper_name: "Договор купли-продажи", paper_number: "17", paper_issued_on: "2026-03-12",
  other_vehicles: "GAZ Next К222КК96",
  owners: ["Орлов", "Белов"].map((last_name, n) => ({
    role: n ? "Покупатель" : "Продавец", kind: "person", name: `${last_name} Иван`, last_name, first_name: "Иван", middle_name: "", address: "",
  })),
};

async function put(page: Page, purpose: string): Promise<string> {
  const sent = page.waitForResponse((r) => r.url().includes(`/api/files?purpose=${purpose}`) && r.status() === 201);
  // A picture of a screen.
  const buffer = await page.screenshot({ type: "png" });
  await page.locator(".paper-reading input[type=file]").setInputFiles([{ name: "screen.png", mimeType: "image/png", buffer }]);
  return ((await (await sent).json()) as { file: { id: string } }).file.id;
}
const there = async (page: Page, file: string) => (await page.request.get(`/api/files/${file}`)).ok();

test("a card and a vehicle are filled from a contract", async ({ page }) => {
  await waitForServer(page);
  await registerUser(page, uniqueEmail("any"), "Анна", "Петрова");
  const s = await createCompany(page);
  await expect(page.locator(".topbar .upload-link")).toHaveCount(0);
  await page.route("**/cards/recognize", (route) =>
    route.fulfill({
      json:
        route.request().method() === "GET"
          ? { available: true }
          : { document_kind: "other", parties: [person("Продавец", "Орлов", "+79120001122"), person("Покупатель", "Белов", "+79023334455")] },
    }),
  );
  await page.goto(`${s.base}/clients/new`);
  const first = await put(page, "party_paper");
  const whose = page.getByTestId("card-parties");
  await expect(whose.getByRole("radio")).toHaveCount(2);
  const keep = page.getByRole("checkbox", { name: t("document_reading.keep_copy") });
  await expect(keep).not.toBeChecked();
  expect(await violations(page)).toEqual([]);
  // Another document in the place of the first one: the first is not kept, and the mark is anew.
  await keep.check();
  const second = await put(page, "party_paper");
  await expect.poll(() => there(page, first)).toBe(false);
  await expect(keep).not.toBeChecked();
  await whose.getByRole("radio", { name: /Орлов/ }).check();
  await expect(page.getByLabel(t("profile.last_name"), { exact: true })).toHaveValue("Орлов");
  await whose.getByRole("radio", { name: /Белов/ }).check();
  await expect(page.getByLabel(t("profile.last_name"), { exact: true })).toHaveValue("Белов");
  const next = page.getByRole("button", { name: t("wizard.next"), exact: true });
  await next.click();
  await next.click();
  // The contacts of the chosen one, not of the first.
  await expect(page.getByLabel(t("clients.contact_value_phone"))).toHaveValue("+79023334455");
  await page.getByRole("button", { name: t("clients.create") }).click();
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Белов");
  const id = /clients\/([0-9a-f-]{36})/.exec(page.url())?.[1] ?? "";
  const card = (await ok(page, "GET", `${s.base}/clients/${id}`)).client as Record<string, unknown>;
  expect(card).toMatchObject({ birth_date: "1985-06-07", papers: [] });
  expect(await there(page, second)).toBe(false);

  // The form left: its file goes with it.
  await page.goto(`${s.base}/clients`);
  await page.getByRole("link", { name: t("clients.new_button") }).click();
  const left = await put(page, "party_paper");
  await expect(whose).toBeVisible();
  await page.getByRole("link", { name: /^←/ }).click();
  await expect.poll(() => there(page, left)).toBe(false);

  // A vehicle: the owner is chosen among those named, the copy is kept by a mark.
  await page.route("**/api/catalog/vehicle-options", async (route) => {
    const answer = await route.fetch();
    await route.fulfill({ response: answer, json: { ...(await answer.json()), paper_recognition: true } });
  });
  await page.route("**/vehicles/recognize", (route) => route.fulfill({ json: VEHICLE }));
  await page.goto(`${s.base}/vehicles/new?relation=client`);
  const contract = await put(page, "vehicle_paper");
  const form = page.locator(".paper-read");
  await expect(page.getByTestId("paper-others")).toContainText("GAZ Next");
  await page.getByTestId("paper-owners").getByRole("radio", { name: /Белов/ }).check();
  await expect(form.getByLabel(t("vehicles.owner_last_name"))).toHaveValue("Белов");
  // The buyer is a client already: the card made above is offered.
  await form.getByRole("button", { name: /Белов Иван/ }).click();
  await expect(keep).not.toBeChecked();
  await keep.check();
  expect(await violations(page)).toEqual([]);
  await page.getByRole("button", { name: t("vehicles.create") }).click();
  await expect(page.locator(".document-summary")).toContainText("Договор купли-продажи");
  expect(await there(page, contract)).toBe(true);
});
