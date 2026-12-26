import { expect, test } from "@playwright/test";
import { CHECKPOINT, mockApi, tokenUrl } from "./mocks";

test("AC-5: simulation next to the curve of the same pool, with the checkpoint number", async ({ page }) => {
  await mockApi(page);
  await page.goto(tokenUrl());
  await page.getByRole("button", { name: /^Simulation/ }).click();
  const proof = page.getByRole("region", { name: "Live simulation" });
  await proof.getByRole("button", { name: "Check against live network state" }).click();
  await expect(proof).toContainText("$967.70");
  await expect(proof).toContainText("$967.74");
  await expect(proof).toContainText(new RegExp(CHECKPOINT.toLocaleString("en-US") + "|" + CHECKPOINT));
});
