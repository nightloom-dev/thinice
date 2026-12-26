import { expect, test } from "@playwright/test";
import { mockApi, tokenUrl } from "./mocks";

test("AC-2: TreasuryCap at a regular address gives the broken verdict and names the reason", async ({ page }) => {
  await mockApi(page, { mint: "danger" });
  await page.goto(tokenUrl(100));
  await expect(page.getByRole("status", { name: "Verdict" })).toContainText(/danger/i);
  await expect(page.getByRole("status", { name: "Verdict" })).toContainText(/mint/i);
  // The Contract row names the reason without being expanded; the checks are inside it.
  const row = page.getByRole("button", { name: /^Contract/ });
  await expect(row).toContainText("can mint more");
  await row.click();
  await expect(page.getByRole("region", { name: "Token rights" }).getByRole("listitem").filter({ hasText: "Minting" }))
    .toContainText("Danger");
});
