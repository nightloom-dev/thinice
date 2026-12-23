import { expect, test } from "@playwright/test";
import { mockApi, tokenUrl } from "./mocks";

test("AC-2: TreasuryCap у обычного адреса — вердикт broken, причина названа", async ({ page }) => {
  await mockApi(page, { mint: "danger" });
  await page.goto(tokenUrl(100));
  await expect(page.getByRole("status", { name: "Verdict" })).toContainText(/danger/i);
  await expect(page.getByRole("status", { name: "Verdict" })).toContainText(/mint/i);
  // Причину называет и строка Contract, не раскрываясь; проверки — внутри неё.
  const row = page.getByRole("button", { name: /^Contract/ });
  await expect(row).toContainText("can mint more");
  await row.click();
  await expect(page.getByRole("region", { name: "Token rights" }).getByRole("listitem").filter({ hasText: "Minting" }))
    .toContainText("Danger");
});
