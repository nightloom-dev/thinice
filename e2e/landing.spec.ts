// Лендинг `/`: своего сценария в ACCEPTANCE.md нет, поведение — DESIGN.md «Лендинг `/`». Сумма меняется вместе со снимком.
import { expect, test } from "@playwright/test";
import { LOFI, mockApi } from "./mocks";

test("лендинг: заголовок одной фразой, «Check a trade» ведёт на /check", async ({ page }) => {
  await mockApi(page);
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1, name: /^Buy now, bye \$[\d,]+$/ })).toBeVisible();
  const nav = page.getByRole("navigation", { name: "For judges" });
  await expect(nav.getByRole("link", { name: "Demo" })).toHaveAttribute("href", `/t/${encodeURIComponent(LOFI)}?amount=2000`);
  await page.getByRole("link", { name: "Check a trade" }).first().click();
  await expect(page).toHaveURL(/\/check$/);
});

test("лендинг: на 375 px вбок не прокручивается", async ({ page }) => {
  await mockApi(page);
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto("/");
  // Рукописный шрифт шире запасного: ширину смотрим, когда он загрузился. Обрезку снимаем: она прячет то, что вылезло.
  const width = await page.evaluate(() => document.fonts.ready.then(() => {
    document.querySelector<HTMLElement>(".land")!.style.overflowX = "visible";
    return document.documentElement.scrollWidth;
  }));
  expect(width).toBeLessThanOrEqual(375);
});
