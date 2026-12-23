import { expect, test } from "@playwright/test";
import { CHECKPOINT, mockApi, tokenUrl } from "./mocks";

test("AC-5: симуляция рядом с кривой того же пула и номером чекпоинта", async ({ page }) => {
  await mockApi(page);
  await page.goto(tokenUrl());
  // Сначала открывается строка, внутри неё — кнопка симуляции.
  await page.getByRole("button", { name: /^Check against live network state/ }).click();
  const proof = page.getByRole("region", { name: "Live simulation" });
  await proof.getByRole("button", { name: "Check against live network state" }).click();
  await expect(proof).toContainText("$967.70");
  await expect(proof).toContainText("$967.74");
  await expect(proof).toContainText(new RegExp(CHECKPOINT.toLocaleString("en-US") + "|" + CHECKPOINT));
});
