import { expect, test } from "@playwright/test";
import { mockApi, tokenUrl } from "./mocks";

test("AC-1: у $LOFI права в порядке, UpgradeCap — справка, а не предупреждение", async ({ page }) => {
  await mockApi(page);
  await page.goto(tokenUrl());
  await page.getByRole("button", { name: /^Contract/ }).click();
  const rights = page.getByRole("region", { name: "Token rights" });
  for (const title of ["Minting", "Freezing", "Upgrades"])
    await expect(rights.getByRole("listitem").filter({ hasText: title })).toContainText("OK");
  await expect(rights.getByText("The creator can still change the code, but not the supply or balances.")).toBeVisible();
  await expect(rights.getByText(/Warning|Danger/)).toHaveCount(0);
});
