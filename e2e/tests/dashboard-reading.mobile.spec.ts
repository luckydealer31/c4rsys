import { expect, test } from "@playwright/test";

import { violations } from "../lib/a11y";
import { createCompany, registerUser, uniqueEmail, waitForServer } from "../lib/api";
import { readDocuments } from "../lib/docker";
import { t } from "../lib/i18n";
import { PHOTO, issueRental, sideScroll, smallTargets, startIssueInspection } from "../lib/mobile";

// ТЗ § 25.9.4, stage 3: the mileage is taken from a photo of the dashboard, never from the trip
// counter, and stands in the inspection only after a check.
test("the mileage is read from a photo of the dashboard", async ({ page }) => {
  await waitForServer(page);
  await registerUser(page, uniqueEmail("dash"), "Анна", "Петрова");
  const s = await createCompany(page);
  const rental = await issueRental(page, s);
  await startIssueInspection(page, s, rental);
  const reader = page.getByTestId("document-reader");
  const mileage = page.getByLabel(t("inspections.odometer", { unit: "km" }));

  async function take(answer: Record<string, string>, n: number) {
    await page.getByRole("button", { name: t("document_reading.add_dashboard") }).click();
    await page.getByLabel(t("document_reading.files")).setInputFiles({
      name: `dash-${n}.png`,
      mimeType: "image/png",
      buffer: Buffer.concat([PHOTO, Buffer.from(String(n))]),
    });
    await page.getByRole("button", { name: t("document_reading.read"), exact: true }).click();
    await expect(reader.getByText(t("document_reading.state_queued"))).toBeVisible();
    await readDocuments({ dashboard: answer });
    await reader.getByRole("button", { name: t("document_reading.check") }).click();
  }

  await take({ odometer: "", trip: "120.5", unit: "km" }, 1);
  await expect(page.getByTestId("reading-warnings")).toContainText(t("document_reading.warning_trip_only", { value: "120.5" }));
  await page.keyboard.press("Escape");
  await reader.getByRole("button", { name: `${t("document_reading.drop")}: dash-1.png` }).click();
  // The button of the next photo moves up when the list is gone.
  await expect(reader.getByRole("listitem")).toHaveCount(0);

  await take({ odometer: "10000", trip: "120.5", unit: "km" }, 2);
  await expect(page.getByTestId("reading-warnings")).toHaveCount(0);
  expect(await sideScroll(page)).toBeLessThanOrEqual(1);
  expect(await smallTargets(page)).toEqual([]);
  expect(await violations(page)).toEqual([]);
  await expect(mileage).toHaveValue("");
  await page.getByRole("button", { name: t("document_reading.apply_dashboard") }).click();
  await expect(mileage).toHaveValue("10000");
  // Saved with the inspection, the photo too.
  await expect(reader.getByRole("listitem")).toHaveCount(0);
  await page.reload();
  await expect(mileage).toHaveValue("10000");
});
