import { expect, test } from "@playwright/test";
import { CLAIMS, LOFI, mockApi } from "./mocks";

test.fixme("AC-6: из поста найдены токен и сумма, у каждого обещания есть статус", async ({ page }) => {
  await mockApi(page, { resolve: { kind: "post", coinType: LOFI, amountUsd: 500, claims: [...CLAIMS], truncated: false } });
  await page.goto("/");
  const input = page.getByRole("textbox");
  await input.fill("$LOFI going to 10x this week, no one can mint more, liquidity is $5M deep. Aping $500");
  await input.press("Enter");
  await expect(page).toHaveURL(/\/t\/.*amount=500/);
  const claims = page.getByRole("region", { name: "Claims in the post" }).getByRole("listitem");
  await expect(claims).toHaveCount(3);
  await expect(claims.filter({ hasText: CLAIMS[0].quote })).toContainText("not checkable");
  await expect(claims.filter({ hasText: CLAIMS[1].quote })).toContainText("supported");
  await expect(claims.filter({ hasText: CLAIMS[2].quote })).toContainText("contradicted");
});
