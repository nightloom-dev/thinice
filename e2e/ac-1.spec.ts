import { expect, test } from "@playwright/test";
import { LOFI, mockApi, tokenUrl } from "./mocks";

test("AC-1: $LOFI rights are fine and UpgradeCap is a note, not a warning", async ({ page }) => {
  await mockApi(page);
  await page.goto(tokenUrl(1_000, LOFI));
  await page.getByRole("button", { name: /^Contract/ }).click();
  const rights = page.getByRole("region", { name: "Token rights" });
  for (const title of ["Minting", "Freezing", "Upgrades"])
    await expect(rights.getByRole("listitem").filter({ hasText: title })).toContainText("OK");
  await expect(rights.getByText("The creator can still change the code, but not the supply or balances.")).toBeVisible();
  await expect(rights.getByText(/Warning|Danger/)).toHaveCount(0);
});
