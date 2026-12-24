import { expect, test } from "@playwright/test";
import { CLAIMS, LOFI, mockApi } from "./mocks";

test("AC-6: из поста найдены токен и сумма, у каждого обещания есть статус", async ({ page }) => {
  await mockApi(page, { resolve: { kind: "post", coinType: LOFI, amountUsd: 500, claims: [...CLAIMS], truncated: false } });
  await page.goto("/check");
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

test("AC-6: пост, вставленный прямо на /post, разобран там же и ведёт на экран токена с той же суммой", async ({ page }) => {
  await mockApi(page, { resolve: { kind: "post", coinType: LOFI, amountUsd: 500, claims: [...CLAIMS], truncated: false } });
  await page.goto("/post");
  await page.getByRole("textbox", { name: "Text of an X post" }).fill("$LOFI going to 10x this week, no one can mint more, liquidity is $5M deep. Aping $500");
  await page.getByRole("button", { name: "Check", exact: true }).click();
  const lines = page.getByRole("region", { name: "Claims in the post" }).getByRole("listitem");
  const claims = lines.filter({ hasText: /not checkable|supported|contradicted/ });
  await expect(claims).toHaveCount(3);
  // Сумма из поста — своей строкой: не обещание, а сколько из неё вернётся.
  await expect(lines).toHaveCount(4);
  await expect(lines.filter({ hasText: "Aping $500" })).toContainText(/\$\d+ back/);
  await expect(claims.nth(0)).toContainText("not checkable");
  await expect(claims.nth(1)).toContainText("supported");
  await expect(claims.nth(2)).toContainText("contradicted");
  await page.getByRole("link", { name: "Check this trade" }).click();
  await expect(page).toHaveURL(/\/t\/.*amount=500/);
});
