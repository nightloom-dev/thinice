// Лендинг `/`: своего сценария в ACCEPTANCE.md нет, поведение — DESIGN.md «Лендинг `/`». Сумма меняется вместе со снимком.
import { expect, test } from "@playwright/test";
import { LOFI, mockApi } from "./mocks";

test("лендинг: заголовок одной фразой, «Check a trade» ведёт на /check", async ({ page }) => {
  await mockApi(page);
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1, name: /^Buy now, bye \$[\d,]+$/ })).toBeVisible();
  await expect(page.getByRole("link", { name: /^Real sums from/ })).toHaveAttribute("href", `/t/${encodeURIComponent(LOFI)}?amount=2000`);
  await page.getByRole("navigation", { name: "Site" }).getByRole("link", { name: "Check a trade" }).click();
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

test("лендинг: прокрутка доводит падение до последней суммы", async ({ page }) => {
  await mockApi(page);
  await page.goto("/");
  const spoken = await page.getByText(/^You put in \$2,000\. If \d+ linked wallets sell, smallest first/).textContent();
  const last = spoken!.match(/(\$[\d,]+)\.$/)![1]!;
  const sum = page.locator(".fall-sum");
  await expect(sum).toHaveText(/^\$2,000\s*in$/);
  // Низ падения — на 70 % окна: конец линии (52 %) уже прошёл последний слив, а сумма под ним ещё на экране.
  await page.evaluate(() => scrollBy(0, document.querySelector(".fall")!.getBoundingClientRect().bottom - innerHeight * 0.7));
  await expect(sum).toHaveText(`${last}back`);
  // Не ровно 1: на дробных координатах браузер отдаёт 1 − 2⁻²⁴ и для целиком видимой суммы. 1 % её высоты — меньше пикселя на телефоне.
  await expect(sum).toBeInViewport({ ratio: 0.99 });
});

test("лендинг: «Back to top» с клавиатуры возвращает в начало страницы", async ({ page }) => {
  await mockApi(page);
  await page.goto("/");
  const scrolled = () => page.evaluate(() => scrollY);
  const up = page.getByRole("link", { name: "Back to top" });
  await up.focus();
  await expect.poll(scrolled).toBeGreaterThan(0);
  await up.press("Enter");
  await expect.poll(scrolled).toBe(0);
});
