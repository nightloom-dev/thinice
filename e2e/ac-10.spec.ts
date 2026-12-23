import { expect, test } from "@playwright/test";
import { mockApi, tokenUrl, WALLET } from "./mocks";

test("AC-10: на 375 px без кошелька доступно всё, кроме отправки свопа", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await mockApi(page);
  for (const url of ["/", tokenUrl(), `/w/${WALLET}`]) {
    await page.goto(url);
    await expect(page.getByText("Not an official Lofi product. Not financial advice.")).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth), url).toBeLessThanOrEqual(375);
  }
  await page.goto(tokenUrl(20_000));
  await expect(page.getByRole("slider")).toBeVisible();
  await expect(page.getByRole("button", { name: "Share" })).toBeEnabled();
  await page.getByRole("button", { name: "Fix this trade" }).click();
  await expect(page.getByText("if price recovers between steps")).toBeVisible();
  await expect(page.getByRole("main").getByRole("button", { name: "Connect wallet" })).toBeVisible();
  await expect(page.getByRole("button", { name: /^Sign/ })).toHaveCount(0);
});
