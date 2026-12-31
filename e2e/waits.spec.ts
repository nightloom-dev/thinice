import { expect, test, type Locator, type Page } from "@playwright/test";
import { cleanWallet, detailedTrade, mapUrl, mockApi, TRADE_DIGEST, WALLET } from "./mocks";

const phrase = (page: Page) => page.getByRole("heading", { level: 1 });
const lead = (page: Page) => page.locator(".print-lead").first();
/** The answer to this request is held back until the returned function is called. */
async function hold(page: Page, api: string) {
  let release = () => {};
  const held = new Promise<void>((resolve) => { release = resolve; });
  await page.route(`**/api/${api}?*`, async (route) => { await held; await route.fallback(); });
  return () => release();
}
/** Remembers where they are and how high the headline is: its lines are kept for the answer. Less than a pixel is not a move. */
async function remember(page: Page, ...more: Locator[]) {
  const read = async () => {
    await page.evaluate(() => document.fonts.ready);
    return Promise.all([phrase(page), lead(page), ...more].map(async (el, i) => {
      const { x, y, height } = (await el.boundingBox())!;
      return [x, y, i ? 0 : height];
    }));
  };
  const before = await read();
  return async () => {
    const after = await read();
    const moved = after.flat().map((n, i) => Math.abs(n - before.flat()[i]!));
    expect(Math.max(...moved), `${JSON.stringify(before)} → ${JSON.stringify(after)}`).toBeLessThan(1);
  };
}
/** One line under the phrase, inside the screen and above the text. */
async function underlined(page: Page, says: string) {
  await expect(phrase(page)).toContainText(says);
  const line = page.locator("h1 .ti-progress");
  await expect(line).toHaveCount(1);
  await expect(line).not.toHaveAttribute("data-got");
  const [stroke, text] = [(await line.boundingBox())!, (await lead(page).boundingBox())!];
  expect(stroke.x + stroke.width).toBeLessThanOrEqual(page.viewportSize()!.width);
  expect(stroke.y + stroke.height).toBeLessThanOrEqual(text.y + 8);   // the line of text has free space above its letters
  return line;
}

test("map: the list and the text keep their place while the wallets are looked for", async ({ page }) => {
  await mockApi(page);
  const release = await hold(page, "clusters");
  await page.goto(mapUrl());
  await underlined(page, "looking for links between them");
  await expect(page.locator(".outs .ti-scenario")).toHaveCount(3);
  const stays = await remember(page, page.getByText("If they sell before you", { exact: true }));
  release();
  await expect(phrase(page)).toContainText("$852 back");
  await stays();
});

/** How much of the line can be seen once its last animation has run for so many seconds. */
const drawnAfter = (line: Locator, seconds: number[]) => line.evaluate((el, seconds) => {
  const last = el.getAnimations().at(-1)!;
  last.pause();
  return seconds.map((s) => {
    last.currentTime = s * 1_000;
    return 100 - parseFloat(getComputedStyle(el).clipPath.split(" ")[1]!);
  });
}, seconds);

test("a long wait: the line goes on growing, and leaves its end to the answer", async ({ page }) => {
  await mockApi(page);
  const [pools, wallets] = [await hold(page, "curve"), await hold(page, "clusters")];
  await page.goto(mapUrl());
  const line = await underlined(page, "looking for links between them");
  await expect(line).toBeVisible();
  // The pools take 2.5 seconds, the wallets 9: three and fifteen times as long. The first part ends at 30%.
  const first = await drawnAfter(line, [1, 2.5, 8, 20, 38]);
  expect(first).toEqual([...first].sort((a, b) => a - b));
  expect([first[0]! > 5, first[3]! - first[2]! > 1, first[4]! - first[3]! > 1, first[4]! < 30]).toEqual([true, true, true, true]);
  pools();
  await expect.poll(() => line.evaluate((el) => el.getAnimations().length)).toBe(2);
  const second = await drawnAfter(line, [0.12, 9, 30, 100]);
  expect(second[0]).toBeCloseTo(30, 0);
  expect([second[1]! > 70, second[2]! - second[1]! > 3, second[3]! - second[2]! > 3, second[3]! < 100]).toEqual([true, true, true, true]);
  wallets();
});

test("the first part comes at once: the line starts with the phrase all the same", async ({ page }) => {
  await mockApi(page);
  await hold(page, "clusters");
  await page.goto(mapUrl());
  const line = await underlined(page, "looking for links between them");
  await expect.poll(() => line.evaluate((el) => 100 - parseFloat(getComputedStyle(el).clipPath.split(" ")[1]!))).toBeGreaterThan(10);
});

test("a past trade: printed with empty lines, and the answer takes their place", async ({ page }) => {
  await mockApi(page, { trade: detailedTrade });
  const release = await hold(page, "trade");
  await page.goto(`/w/tx/${TRADE_DIGEST}`);
  await underlined(page, "reading it");
  // Whose wallet it is comes with the answer, so its tabs can't be pressed yet.
  const tabs = page.locator(".trade-tabs"), tab = tabs.getByText("In hand now");
  await expect(tabs).toHaveAttribute("inert");
  const stays = await remember(page, tab);
  release();
  await expect(phrase(page)).toContainText(/Bought LOFI\s*for \$10,000/);
  await stays();
  await page.getByRole("link", { name: "In hand now" }).click();
  await page.waitForURL(`**/w/${WALLET}`);
});

test("how a wallet trades: the pen writes the answer where it has waited", async ({ page }) => {
  await mockApi(page, { wallet: cleanWallet });
  const release = await hold(page, "wallet");
  await page.goto(`/w/${WALLET}?tab=trades`);
  const line = await underlined(page, "reading the trades");
  await expect(page.getByRole("region", { name: "Mistakes" })).toHaveAttribute("aria-busy", "true");
  const stays = await remember(page);
  release();
  await expect(phrase(page)).toContainText(/1 trade,\s*no mistakes found/);
  await expect(line).toHaveAttribute("data-got", "all");
  await stays();
});
