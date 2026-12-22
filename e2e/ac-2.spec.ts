import { expect, test } from "@playwright/test";
import { mockApi, tokenUrl } from "./mocks";

test.fixme("AC-2: TreasuryCap у обычного адреса — вердикт broken, причина названа", async ({ page }) => {
  await mockApi(page, { mint: "danger" });
  await page.goto(tokenUrl(100));
  await expect(page.getByRole("status", { name: "Verdict" })).toContainText(/broken/i);
  await expect(page.getByRole("status", { name: "Verdict" })).toContainText(/mint/i);
  await expect(page.getByRole("region", { name: "Token rights" }).getByRole("listitem").filter({ hasText: "Minting" }))
    .toContainText("Danger");
});
