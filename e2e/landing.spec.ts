import { expect, test } from "@playwright/test";
import { mockApi } from "./mocks";

test("landing: the headline is one phrase, 'Check a trade' leads to /check", async ({ page }) => {
  await mockApi(page);
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1, name: /^Buy now, bye \$[\d,]+$/ })).toBeVisible();
  await page.getByRole("navigation", { name: "Site" }).getByRole("link", { name: "Check a trade" }).click();
  await expect(page).toHaveURL(/\/check$/);
});

test("landing: no horizontal scroll at 375 px", async ({ page }) => {
  await mockApi(page);
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto("/");
  // The handwritten font is wider than the fallback, so measure after it loads. Clipping is switched off because it
  // hides overflow.
  const width = await page.evaluate(() => document.fonts.ready.then(() => {
    document.querySelector<HTMLElement>(".land")!.style.overflowX = "visible";
    return document.documentElement.scrollWidth;
  }));
  expect(width).toBeLessThanOrEqual(375);
});

test("landing: scrolling takes the fall down to the last amount", async ({ page }) => {
  await mockApi(page);
  await page.goto("/");
  const spoken = await page.getByText(/^You put in \$2,000\. If \d+ linked wallets sell, smallest first/).textContent();
  const last = spoken!.match(/(\$[\d,]+)\.$/)![1]!;
  const sum = page.locator(".fall-sum");
  await expect(sum).toHaveText(/^\$2,000\s*in$/);
  // The bottom of the fall sits at 70% of the window: the line end (52%) has passed the last dump and its amount is
  // still visible.
  await page.evaluate(() => scrollBy(0, document.querySelector(".fall")!.getBoundingClientRect().bottom - innerHeight * 0.7));
  await expect(sum).toHaveText(`${last}back`);
  // Not exactly 1: with fractional coordinates the browser reports 1 − 2⁻²⁴ even for a fully visible amount. 1% of
  // its height is less than a pixel on a phone.
  await expect(sum).toBeInViewport({ ratio: 0.99 });
});

test("landing: 'Back to top' from the keyboard returns to the top of the page", async ({ page }) => {
  await mockApi(page);
  await page.goto("/");
  const scrolled = () => page.evaluate(() => scrollY);
  const up = page.getByRole("link", { name: "Back to top" });
  await up.focus();
  await expect.poll(scrolled).toBeGreaterThan(0);
  await up.press("Enter");
  await expect.poll(scrolled).toBe(0);
});
