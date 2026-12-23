import { expect, test } from "@playwright/test";
import { mockApi, tokenUrl } from "./mocks";

test("AC-2: TreasuryCap у обычного адреса — вердикт broken, причина названа", async ({ page }) => {
  await mockApi(page, { mint: "danger" });
  await page.goto(tokenUrl(100));
  await expect(page.getByRole("status", { name: "Verdict" })).toContainText(/danger/i);
  await expect(page.getByRole("status", { name: "Verdict" })).toContainText(/mint/i);
  // Причина в ответе открывает свою строку доказательств.
  await page.getByRole("list", { name: /^Why/ }).getByRole("link", { name: /mint/i }).click();
  await expect(page.getByRole("region", { name: "Token rights" }).getByRole("listitem").filter({ hasText: "Minting" }))
    .toContainText("Danger");
});
